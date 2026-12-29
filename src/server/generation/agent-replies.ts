import { AsyncLocalStorage } from "node:async_hooks";
import type { AgentReply, AgentReplySnapshot } from "@/contracts/agent-replies";
import type { DrawingProgress } from "@/contracts/submission-diagnostics";
import { getProject } from "../catalog/catalog";
import type { Db } from "../db/connection";
import { DomainFailure } from "../errors";
import type { Attempt } from "../jobs/queue";
import { currentObservation, observe } from "../observability";
import { iso, newId, type Clock } from "../util";

type ReplyScope = { db: Db; clock: Clock; projectId: string; planId: string; activityId?: string; attempt?: Attempt;
  preview?: (slotId:string, bytes:Uint8Array)=>void;
  report?: (slotId: string, progress: DrawingProgress) => void };
const replyScope = new AsyncLocalStorage<ReplyScope>();
export const withAgentReplyScope = <T>(scope: ReplyScope, work: () => T) => replyScope.run(scope, work);

// Capture the slot before SDK tool callbacks cross async boundaries. No free text.
export function previewReporter() {
  const preview = replyScope.getStore()?.preview;
  const slotId = currentObservation()?.fields.slotId;
  if (slotId && preview) return (bytes:Uint8Array)=>preview(slotId,bytes);
}

export function drawingProgressReporter() {
  const report = replyScope.getStore()?.report;
  const slotId = currentObservation()?.fields.slotId;
  if (!slotId || !report) return;
  return (progress: DrawingProgress) => report(slotId, progress);
}

const textLimit = 16_384;
const partialPrefix = (text: string, secret: string) => {
  for (let length = Math.min(text.length, secret.length - 1); length > 0; length--) {
    if (text.endsWith(secret.slice(0, length))) return length;
  }
  return 0;
};

export function modelReplyRecorder(backend: AgentReply["backend"]) {
  const scope = replyScope.getStore();
  if (!scope) return;
  const { db, clock, projectId, planId, attempt, activityId } = scope;
  const slotId = currentObservation()?.fields.slotId ?? null;
  const secrets = new Set<string>();
  let message: { id: string; raw: string; created: string } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let failed = false;

  function save(status: AgentReply["status"]) {
    if (!message || failed) return;
    const raw = message.raw;
    const held = Math.max(0, ...[...secrets].map(secret => partialPrefix(raw, secret)));
    let text = held && (status !== "complete" || raw.length >= textLimit) ? raw.slice(0, -held) : raw;
    for (const secret of secrets) text = text.replaceAll(secret, "[redacted]");
    text = text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").slice(0, textLimit);
    if (!text.trim()) return;
    const now = iso(clock.now());
    try {
      db.run(`INSERT INTO agent_replies
        (id, project_id, plan_id, job_id, attempt_id, slot_id, planning_activity_id, backend, status, text, created_at, updated_at)
        SELECT :id, :project, :plan, :job, :attempt, :slot, :activity, :backend, :status, :text, :created, :now
        WHERE :attempt IS NULL OR EXISTS (
          SELECT 1 FROM jobs j JOIN job_attempts a ON a.id = j.current_attempt_id
          WHERE j.id = :job AND j.project_id = :project AND j.state = 'running'
            AND j.cancel_requested_at IS NULL AND a.id = :attempt AND a.finished_at IS NULL AND a.lease_expires_at > :now
        )
        ON CONFLICT(id) DO UPDATE SET text = excluded.text, status = excluded.status, updated_at = excluded.updated_at`,
      { id: message.id, project: projectId, plan: planId, job: attempt?.jobId ?? null, attempt: attempt?.id ?? null,
        slot: slotId, activity: activityId ?? null, backend, status, text, created: message.created, now });
    } catch {
      failed = true;
      observe("agent.reply_write_failed", { reason: "storage" }, { level: "warn" });
    }
  }

  function finish(status: "complete" | "interrupted") {
    clearTimeout(timer);
    timer = undefined;
    save(status);
    message = undefined;
  }

  return {
    redact(secret?: string | null) {
      if (secret) secrets.add(secret);
    },
    append(delta: string) {
      if (!delta || failed) return;
      message ??= { id: newId("rep"), raw: "", created: iso(clock.now()) };
      const max = textLimit + Math.max(0, ...[...secrets].map(secret => secret.length));
      if (message.raw.length >= max) return;
      const first = !message.raw;
      message.raw = (message.raw + delta.slice(0, max - message.raw.length)).slice(0, max);
      if (first) save("streaming");
      else timer ??= setTimeout(() => { timer = undefined; save("streaming"); }, 100);
    },
    finish,
    hasText: () => !!message?.raw,
  };
}

type ReplySelection = { batchId?: string; runId?: string; planId?: string; planningActivityId?: string; planningPending?: "1" };

export function readAgentReplies(db: Db, clock: Clock, projectId: string, selection: ReplySelection): AgentReplySnapshot {
  getProject(db, projectId);
  const { batchId, runId, planId, planningActivityId } = selection;
  const batch = batchId && db.get("SELECT 1 FROM workspace_batches WHERE project_id = :project AND id = :id", { project: projectId, id: batchId });
  if (batchId && !batch) throw new DomainFailure("not_found", "Production batch not found in this project.");
  const run = runId && db.get<{ planId: string | null }>(`SELECT json_extract(j.request_json, '$.planId') AS planId
    FROM jobs j WHERE j.project_id = :project AND j.id = :job AND j.kind = 'generation'
      AND (:batch IS NULL OR EXISTS (SELECT 1 FROM workspace_batch_jobs b WHERE b.batch_id = :batch AND b.job_id = j.id))`,
  { project: projectId, job: runId, batch: batchId ?? null });
  if (runId && !run) throw new DomainFailure("not_found", "Run not found in this scope.");
  const plan = planId && db.get("SELECT 1 FROM asset_plans WHERE project_id = :project AND id = :plan", { project: projectId, plan: planId });
  if (planId && !plan) throw new DomainFailure("not_found", "Plan not found in this project.");
  const cutoff = iso(new Date(clock.now().getTime() - 180_000));
  const params = { project: projectId, batch: batchId ?? null, job: runId ?? null,
    plan: planId ?? (run ? run.planId : null), activity: planningActivityId ?? null, cutoff };
  const replies = db.all<AgentReply>(`SELECT r.id, r.plan_id AS planId, r.job_id AS jobId, r.slot_id AS slotId, r.backend,
      CASE WHEN r.status = 'streaming' AND (r.updated_at < :cutoff OR (r.job_id IS NOT NULL AND
        (j.state <> 'running' OR j.current_attempt_id <> r.attempt_id))) THEN 'interrupted' ELSE r.status END AS status,
      r.text, r.created_at AS createdAt
    FROM agent_replies r LEFT JOIN jobs j ON j.id = r.job_id
    WHERE r.project_id = :project AND (
      (:activity IS NOT NULL AND r.planning_activity_id = :activity)
      OR (r.job_id IS NOT NULL AND (:job = r.job_id OR (:job IS NULL AND r.job_id IN (
        SELECT b.job_id FROM workspace_batch_jobs b WHERE b.batch_id = :batch AND b.project_id = :project))
        OR (:job IS NULL AND :batch IS NULL AND r.plan_id = :plan)))
      OR (r.job_id IS NULL AND (r.plan_id = :plan OR r.plan_id IN (
        SELECT json_extract(s.value, '$.planId') FROM workspace_batches b, json_each(b.snapshot_json, '$.selections') s
        WHERE b.id = :batch AND b.project_id = :project)))
    )
    ORDER BY r.created_at DESC, r.rowid DESC LIMIT 24`, params).reverse();

  // Keep the subscription responsive during planning and before the first assistant delta.
  const active = db.get("SELECT 1 FROM jobs j WHERE j.project_id = :project AND j.state IN ('queued','running') AND " +
    "(j.id = :job OR (:job IS NULL AND j.id IN (SELECT b.job_id FROM workspace_batch_jobs b WHERE b.batch_id = :batch))) LIMIT 1",
  { project: projectId, job: runId ?? null, batch: batchId ?? null });
  return { replies, running: !!active || selection.planningPending === "1" || replies.some(reply => reply.status === "streaming") };
}

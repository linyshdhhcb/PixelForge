import { randomUUID } from "node:crypto";
import { extractProjectOutline } from "@/agent/project-inventory";
import { PlanBrief, PROJECT_ASSET_LIMIT, type PlanIR, type PlanSlot } from "@/contracts/asset-plan";
import { type ArtReviewInput, type ReleaseCounts, type ReleaseGroupState, type ReleaseInventoryInput, type ReleaseOverview } from "@/contracts/release";
import { canonicalDigest } from "@/domain/canonical-json";
import { getAsset, getProject, getRevision, getStyleRevision } from "../catalog/catalog";
import { DomainFailure, toDomainError } from "../errors";
import { requestExport } from "../export/exports";
import { previewDelivery } from "../export/workspace-delivery";
import { currentObservation, errorCode, measure, newTraceId, observe, runObserved } from "../observability";
import { freezeExecution } from "../runtime-settings";
import type { Studio } from "../studio";
import { iso, isoAfter, sleep } from "../util";
import { createAssetPlan, lookupAssetPlan } from "../generation/planning/asset-harness";
import { groupReleaseChecklist, readReleaseChecklist } from "./release-intake";
import { confirmBatch, createBatch, readBatch, upstreamOutput } from "../generation/execution/workspace-batches";

export async function proposeReleaseInventory(studio: Studio, projectId: string, input: ReleaseInventoryInput) {
  getProject(studio.db, projectId);
  const material = readReleaseChecklist(input.brief);
  if (material.entries.length === input.expectedCount) return { brief: input.brief };
  if (input.expectedCount > PROJECT_ASSET_LIMIT) {
    throw new DomainFailure("budget_exceeded", "Extract prose in smaller groups or paste a complete named inventory.");
  }
  const execution = freezeExecution(studio, input.productionMode).execution;
  const outline = await measure("plan.inventory", () => extractProjectOutline({ prompt: input.brief, locale: input.locale },
    studio.config.paths.dataDir, execution, input.expectedCount, true), "agent");
  const clean = (text: string) => text.replace(/[|｜]/g, "／").replace(/\s+/g, " ").trim();
  return { brief: [clean(outline.shared ?? ""), ...outline.entries.map(item => clean(item.name!) + "｜" + clean(item.brief))]
    .filter(Boolean).join("\n") };
}

export function saveReleaseInventory(studio: Studio, projectId: string, input: ReleaseInventoryInput) {
  const { shared, entries } = readReleaseChecklist(input.brief);
  if (entries.length !== input.expectedCount || entries.some(item => item.name.length > 80 || item.brief.length > 600 || !item.brief)) {
    throw new DomainFailure("coverage_incomplete", "The release inventory must match its declared count and use valid names and briefs.",
      { expected: input.expectedCount, listed: entries.length });
  }
  const grouped = groupReleaseChecklist(entries);
  const digest = canonicalDigest({ shared, entries, locale: input.locale, mode: input.productionMode });
  const created = studio.db.transaction(() => {
    const project = getProject(studio.db, projectId);
    if (!project.activeStyleRevisionId) throw new DomainFailure("validation_failed", "An active style is required.");
    const existing = studio.db.get<{ submission_digest: string | null }>(
      "SELECT submission_digest FROM release_inventories WHERE project_id=:project", { project: projectId });
    if (existing) {
      if (existing.submission_digest === digest) return false;
      throw new DomainFailure("revision_conflict", "This project already has a submitted release inventory.");
    }
    const execution = freezeExecution(studio, input.productionMode, false, project.pixelEnginePreference).id;
    studio.db.run(`INSERT INTO release_inventories
      (project_id,style_revision_id,shared_brief,locale,production_mode,expected_count,auto_run,execution_id,trace_id,submission_digest)
      VALUES (:project,:style,:brief,:locale,:mode,:count,1,:execution,:trace,:digest)`, {
      project: projectId, style: project.activeStyleRevisionId, brief: shared, locale: input.locale, mode: input.productionMode, count: entries.length,
      execution, trace: currentObservation()?.fields.traceId ?? newTraceId(), digest,
    });
    for (const number of new Set(grouped.map(entry => entry.number))) {
      studio.db.run("INSERT INTO release_groups(project_id,number) VALUES (:project,:number)", { project: projectId, number });
    }
    for (const { dependsOn, ...entry } of grouped) {
      studio.db.run(`INSERT INTO release_items (project_id,group_number,ordinal,key,name,brief,dependencies_json)
        VALUES (:project,:number,:ordinal,:key,:name,:brief,:dependencies)`, {
        project: projectId, ...entry, dependencies: JSON.stringify(dependsOn),
      });
    }
    return true;
  });
  observe("release.inventory_saved", { slots: entries.length, created, outcome: "ok" });
  return releaseOverview(studio, projectId);
}

type GroupRow = {
  number: number; batch_state?: string | null; active?: number; export_id: string | null;
  plan_id: string | null; batch_id: string | null; lock_token: string | null; lock_at: string | null;
  error_code: string | null; next_attempt_at: string | null; replan_requested: number; unassigned?: number;
};
type InventoryRow = {
  project_id: string; style_revision_id: string; execution_id: string | null; trace_id: string | null;
  shared_brief: string; locale: "zh-CN" | "en"; production_mode: "agent" | "image"; auto_run: number;
};
type ClaimedGroup = InventoryRow & Pick<GroupRow, "number" | "plan_id" | "batch_id" | "batch_state" | "replan_requested"> & { attempts: number; token: string };
const lockLifetimeMs = 120_000;
function cutoff(studio: Studio) { return isoAfter(studio.clock, -lockLifetimeMs); }

const activeBatch = `b.state='confirmed' AND (
  (b.last_error_json IS NULL AND b.schedule_dirty=1 AND json_array_length(b.snapshot_json,'$.chunks') >
    (SELECT COUNT(*) FROM workspace_batch_jobs WHERE batch_id=b.id))
  OR EXISTS (SELECT 1 FROM workspace_batch_jobs w JOIN jobs j ON j.id=w.job_id
    WHERE w.batch_id=b.id AND (j.state IN ('queued','running') OR j.batch_resume>0))
)`;
const hasUnassignedSlots = `EXISTS (SELECT 1 FROM release_items i JOIN release_slots s ON s.project_id=i.project_id AND s.item_key=i.key
  WHERE i.project_id=g.project_id AND i.group_number=g.number AND s.ordinal<0)`;

export function startReleaseProduction(studio: Studio, projectId: string) {
  const enabled = studio.db.transaction(() => {
    const args = { project: projectId };
    const row = studio.db.get<InventoryRow>("SELECT * FROM release_inventories WHERE project_id=:project", args);
    if (!row) throw new DomainFailure("not_found", "Release inventory not found.");
    if (row.auto_run) return false;
    studio.db.run(`UPDATE release_inventories SET auto_run=1, execution_id=:execution, trace_id=:trace WHERE project_id=:project`,
      { ...args, execution: row.execution_id ?? freezeExecution(studio, row.production_mode, false, getProject(studio.db, projectId).pixelEnginePreference).id,
        trace: row.trace_id ?? currentObservation()?.fields.traceId ?? newTraceId() });
    return true;
  });
  observe("release.production_started", { enabled, outcome: "ok" });
  return releaseOverview(studio, projectId);
}

export function retryReleasePlanning(studio: Studio, projectId: string, number: number) {
  studio.db.transaction(() => {
    const args = { project: projectId, number, cutoff: cutoff(studio) };
    const changed = studio.db.run(`UPDATE release_groups AS g
      SET replan_requested=1, attempts=0, error_code=NULL, next_attempt_at=NULL, lock_at=NULL, lock_token=NULL
      WHERE project_id=:project AND number=:number AND next_attempt_at IS NULL
        AND (error_code IS NOT NULL OR (replan_requested=0 AND ${hasUnassignedSlots}))
        AND (lock_at IS NULL OR lock_at<=:cutoff)
        AND NOT EXISTS (SELECT 1 FROM workspace_batches b WHERE b.id=g.batch_id AND ${activeBatch})
        AND EXISTS (SELECT 1 FROM release_inventories i WHERE i.project_id=:project AND i.auto_run=1)`, args);
    if (!changed.changes) throw new DomainFailure("revision_conflict", "This group does not have stopped planning to resume.");
  });
  observe("release.group_requeued", { group: number, outcome: "ok" });
  return releaseOverview(studio, projectId, number);
}

function claimReleaseGroup(studio: Studio): ClaimedGroup | undefined {
  const db = studio.db;
  const now = iso(studio.clock.now());
  const cutoffAt = cutoff(studio);
  return db.transaction(() => {
    const row = db.get<Omit<ClaimedGroup, "token">>(`SELECT i.*, g.number, g.plan_id, g.batch_id, g.attempts,
        g.replan_requested, draft.state AS batch_state
      FROM release_inventories i JOIN release_groups g ON g.project_id=i.project_id
      LEFT JOIN workspace_batches draft ON draft.id=g.batch_id
      WHERE i.auto_run=1 AND (g.lock_at IS NULL OR g.lock_at<=:cutoff)
        AND (g.plan_id IS NULL OR g.replan_requested=1 OR draft.state='draft')
        AND (g.error_code IS NULL OR g.next_attempt_at<=:now)
        AND NOT EXISTS (SELECT 1 FROM release_groups lease WHERE lease.project_id=i.project_id AND lease.lock_at>:cutoff)
        AND NOT EXISTS (SELECT 1 FROM release_groups waiting JOIN release_inventories owner ON owner.project_id=waiting.project_id
          WHERE owner.execution_id=i.execution_id AND waiting.next_attempt_at>:now)
        AND (SELECT COUNT(*) FROM release_groups active JOIN workspace_batches b ON b.id=active.batch_id
          WHERE active.project_id=i.project_id AND ${activeBatch}) < :backlog
      ORDER BY i.dispatched_at, i.project_id, g.number LIMIT 1`,
    { now, cutoff: cutoffAt, backlog: Math.max(2, studio.config.generationConcurrency) });
    if (!row) return;
    const token = randomUUID();
    const args = { project: row.project_id, number: row.number, now, token };
    db.run(`UPDATE release_groups SET lock_token=:token, lock_at=:now, attempts=attempts+1, error_code=NULL, next_attempt_at=NULL
      WHERE project_id=:project AND number=:number`, args);
    db.run("UPDATE release_inventories SET dispatched_at=:now WHERE project_id=:project", { project: row.project_id, now });
    return { ...row, attempts: row.attempts + 1, token };
  });
}

async function planClaimedGroup(studio: Studio, group: ClaimedGroup) {
  const db = studio.db;
  const projectId = group.project_id;
  const args = { project: projectId, number: group.number, token: group.token };
  const entries = db.all<{ key: string; name: string; brief: string; dependencies_json: string }>(
    "SELECT key,name,brief,dependencies_json FROM release_items WHERE project_id=:project AND group_number=:number ORDER BY ordinal",
    { project: projectId, number: group.number }).map(({ dependencies_json, ...entry }) => ({
      ...entry, unit: "Release " + group.number, dependsOn: JSON.parse(dependencies_json) as string[],
    }));
  const groupKey = { project: projectId, number: group.number };
  const assigned = new Map(db.all<{ slot_id: string; job_id: string | null }>(`SELECT s.slot_id,w.job_id FROM release_items i
    JOIN release_slots s ON s.project_id=i.project_id AND s.item_key=i.key
    LEFT JOIN workspace_batch_jobs w ON w.batch_id=s.batch_id AND w.ordinal=s.ordinal
    WHERE i.project_id=:project AND i.group_number=:number AND s.ordinal>=0`, groupKey).map(row => [row.slot_id, row.job_id]));
  const previous = group.plan_id ? lookupAssetPlan(db, projectId, group.plan_id).plan : undefined;
  const replanKeys = previous && new Set(previous.slots.filter(slot => slot.requirement === "required" && !assigned.has(slot.id) &&
    (!slot.engine || slot.blockedBy.some(reason => reason !== "dependency_unavailable"))).map(slot => slot.spec.key));
  const brief = PlanBrief.parse({ prompt: [group.shared_brief, ...entries.map(item => item.name + "｜" + item.brief)].filter(Boolean).join("\n"),
    locale: group.locale, productionMode: group.production_mode, previousPlanId: group.plan_id ?? undefined });
  if (!group.execution_id) throw new DomainFailure("internal", "Release execution settings were not recorded.");
  let batchId: string | null = null;
  let slots = 0;
  let ready = 0;
  let blocked = 0;
  function attach({ planId, plan }: { planId: string; plan: PlanIR }) {
    if (!db.get("SELECT 1 FROM release_groups WHERE project_id=:project AND number=:number AND lock_token=:token", args)) {
      throw new DomainFailure("revision_conflict", "The planning lease has expired.");
    }
    const byId = new Map(plan.slots.map(slot => [slot.id, slot]));
    const upstreamJobs: Record<string, string> = {};
    const availability = new Map<string, boolean>();
    function runnable(slot: PlanSlot): boolean {
      const known = availability.get(slot.id);
      if (known !== undefined) return known;
      const job = assigned.get(slot.id);
      let available = Boolean(slot.engine && !slot.blockedBy.length);
      if (available && assigned.has(slot.id)) {
        available = false;
        if (job) {
          try {
            upstreamOutput(db, projectId, job, planId, slot);
            upstreamJobs[slot.id] = job;
            available = true;
          } catch (error) {
            if (!(error instanceof DomainFailure) || error.code !== "coverage_incomplete") throw error;
          }
        }
      } else if (available) {
        available = slot.dependencies.every(id => {
          const dependency = byId.get(id);
          return dependency !== undefined && runnable(dependency);
        });
      }
      availability.set(slot.id, available);
      return available;
    }
    const required = plan.slots.filter(slot => slot.requirement === "required");
    slots = plan.slots.length;
    const slotIds = required.filter(slot => !assigned.has(slot.id) && runnable(slot)).map(slot => slot.id);
    const batch = slotIds.length ? createBatch(studio, projectId, {
      entireProject: assigned.size === 0, selections: [{ planId, digest: plan.digest, slotIds }],
    }, false, upstreamJobs) : null;
    const itemKeys = new Set(entries.map(entry => entry.key));
    const ordinals = new Map(batch?.snapshot.logical.map(row => [row.slot.id, row.ordinal]));
    db.run(`DELETE FROM release_slots WHERE project_id=:project AND ordinal<0
      AND item_key IN (SELECT key FROM release_items WHERE project_id=:project AND group_number=:number)`, groupKey);
    for (const slot of required) {
      if (!itemKeys.has(slot.spec.key) || assigned.has(slot.id)) continue;
      const ordinal = ordinals.get(slot.id) ?? -1;
      if (ordinal < 0) blocked++;
      else ready++;
      db.run("INSERT INTO release_slots(project_id,item_key,slot_id,ordinal,batch_id) VALUES (:project,:key,:slot,:ordinal,:batch)", {
        project: projectId, key: slot.spec.key, slot: slot.id, ordinal, batch: ordinal >= 0 ? batch!.id : null,
      });
    }
    batchId = batch?.id ?? null;
    const error = !batch && blocked ? (assigned.size || required.some(slot => slot.blockedBy.includes("planning_incomplete"))
      ? "coverage_incomplete" : "capability_missing") : null;
    db.run(`UPDATE release_groups SET plan_id=:plan, batch_id=COALESCE(:batch,batch_id), export_id=NULL, error_code=:error, replan_requested=0
      WHERE project_id=:project AND number=:number AND lock_token=:token`, {
      ...args, plan: planId, batch: batchId, error,
    });
  }
  // Older workers persisted the plan but stopped the whole group. Start its valid work before calling the model again.
  const reusePlan = previous && !group.batch_id && previous.slots.some(slot => slot.requirement === "required" && slot.engine && !slot.blockedBy.length);
  if (reusePlan) db.transaction(() => attach({ planId: group.plan_id!, plan: previous }));
  else await createAssetPlan(studio, projectId, brief, undefined, false, undefined, {
    inventory: { entries, shared: group.shared_brief }, styleRevisionId: group.style_revision_id, executionId: group.execution_id, replanKeys, attach,
  });
  observe("release.group_planned", { group: group.number, slots, ready, blocked, fallback: Boolean(reusePlan), outcome: ready ? "ok" : "blocked" });
  return batchId;
}

/** One durable planner step. Confirmed production uses the ordinary job queue and checkpoints. */
export async function processNextReleaseGroup(studio: Studio, workerId?: string): Promise<boolean> {
  const group = claimReleaseGroup(studio);
  if (!group) return false;
  const { db } = studio;
  const args = { project: group.project_id, number: group.number, token: group.token };
  return runObserved(studio.telemetry, "worker", {
    traceId: group.trace_id ?? undefined, projectId: group.project_id, workerId, planId: group.plan_id ?? undefined,
  }, async () => {
    observe("release.group_claimed", { group: group.number, attempt: group.attempts });
    const timer = setInterval(() => {
      try {
        db.run("UPDATE release_groups SET lock_at=:now WHERE project_id=:project AND number=:number AND lock_token=:token",
          { ...args, now: iso(studio.clock.now()) });
      } catch (error) {
        observe("worker.loop_failed", { code: errorCode(error), reason: "heartbeat", group: group.number }, { level: "warn" });
      }
    }, 20_000);
    timer.unref();
    try {
      const batchId = group.batch_state === "draft" ? group.batch_id : await planClaimedGroup(studio, group);
      if (batchId) {
        db.transaction(() => {
          if (!db.get("SELECT 1 FROM release_groups WHERE project_id=:project AND number=:number AND lock_token=:token", args)) return;
          const batch = readBatch(db, group.project_id, batchId);
          const styleId = batch.snapshot.styleRevisionId;
          if (styleId !== group.style_revision_id && getStyleRevision(db, group.project_id, styleId).payloadDigest !==
              getStyleRevision(db, group.project_id, group.style_revision_id).payloadDigest) {
            throw new DomainFailure("revision_conflict", "The draft does not use the release's frozen style.");
          }
          confirmBatch(studio, group.project_id, batch.id, batch.digest, false, styleId);
          db.run("UPDATE release_groups SET replan_requested=0 WHERE project_id=:project AND number=:number AND lock_token=:token", args);
        });
        observe("release.group_enqueued", { group: group.number, batchId, outcome: "ok" });
      }
    } catch (error) {
      const failure = toDomainError(error);
      const requeued = failure.details?.providerStatus === 429 && failure.details?.submissionRejected === true && group.attempts < 3;
      const next = requeued ? isoAfter(studio.clock, Math.max(30_000 * 2 ** (group.attempts - 1), Number(failure.details?.retryAfterMs) || 0)) : null;
      db.run(`UPDATE release_groups SET error_code=:error, next_attempt_at=:next
        WHERE project_id=:project AND number=:number AND lock_token=:token`, { ...args, error: failure.code, next });
      observe("release.group_failed", { group: group.number, attempt: group.attempts, code: failure.code, requeued, outcome: "failed" }, { level: "warn" });
    } finally {
      clearInterval(timer);
      db.run("UPDATE release_groups SET lock_token=NULL, lock_at=NULL WHERE project_id=:project AND number=:number AND lock_token=:token", args);
    }
    return true;
  });
}

export async function runReleaseProduction(studio: Studio, workerId: string, stop: AbortSignal) {
  while (!stop.aborted) {
    try { if (await processNextReleaseGroup(studio, workerId)) continue; }
    catch (error) {
      studio.telemetry.write("worker", "worker.loop_failed", { traceId: newTraceId(), workerId },
        { code: errorCode(error), reason: "loop" }, "error");
    }
    await sleep(1_000, stop).catch(() => undefined);
  }
}

const deliveryRows = "FROM release_items i JOIN release_groups g ON g.project_id=i.project_id AND g.number=i.group_number "
  + "LEFT JOIN release_slots s ON s.project_id=i.project_id AND s.item_key=i.key "
  + "LEFT JOIN workspace_batch_jobs w ON w.batch_id=s.batch_id AND w.ordinal=s.ordinal "
  + "LEFT JOIN workspace_batches b ON b.id=s.batch_id LEFT JOIN jobs j ON j.id=w.job_id "
  + "LEFT JOIN job_parts p ON p.job_id=w.job_id AND p.part_key=s.slot_id "
  + "LEFT JOIN asset_revisions original ON original.id=json_extract(p.processed_json,'$.output.revisionId') AND original.project_id=i.project_id "
  + "LEFT JOIN assets a ON a.id=original.asset_id AND a.archived_at IS NULL "
  + "LEFT JOIN asset_revisions r ON r.id=a.approved_revision_id AND r.status='approved' "
  + "AND EXISTS (SELECT 1 FROM revision_files f WHERE f.revision_id=r.id AND f.project_id=i.project_id) "
  + "LEFT JOIN release_art_reviews art ON art.revision_id=r.id AND art.project_id=i.project_id "
  + "WHERE i.project_id=:project AND (:number IS NULL OR i.group_number=:number)";

type Item = { name: string; key: string; group_number: number; required: number; generated: number; accepted: number; blocked: number; rework: number };
function items(studio: Pick<Studio, "db">, projectId: string, number: number | null = null) {
  return studio.db.all<Item>(`SELECT i.name, i.key, i.group_number, COUNT(s.slot_id) required, COUNT(r.id) generated,
    COUNT(*) FILTER (WHERE art.decision='approved') accepted, COUNT(*) FILTER (WHERE art.decision='rework') rework,
    COUNT(*) FILTER (WHERE r.id IS NULL AND (s.ordinal<0 OR (s.slot_id IS NULL AND g.error_code IS NOT NULL AND g.next_attempt_at IS NULL)
      OR b.state='cancelled' OR b.last_error_json IS NOT NULL OR j.state IN ('cancelled','failed','needs_attention','succeeded')
      OR p.execution_state IN ('failed','blocked','uncertain'))) blocked
    ${deliveryRows} GROUP BY i.key ORDER BY i.ordinal`, { project: projectId, number });
}

function counts(rows: Item[]): ReleaseCounts {
  const total: ReleaseCounts = { expected: rows.length, planned: 0, generated: 0, accepted: 0, blocked: 0, rework: 0 };
  for (const row of rows) {
    if (row.required) total.planned++;
    if (row.required && row.generated === row.required) total.generated++;
    if (row.required && row.accepted === row.required) total.accepted++;
    if (row.blocked) total.blocked++;
    if (row.rework) total.rework++;
  }
  return total;
}

export function releaseProgress(db: Studio["db"], projectId: string) {
  const inventory = db.get<{ auto_run: number }>("SELECT auto_run FROM release_inventories WHERE project_id=:p", { p: projectId });
  return inventory ? { ...counts(items({ db }, projectId)), autoRun: Boolean(inventory.auto_run) } : null;
}

// requestExport freezes sorted, distinct root revisions. Compare the same set in the
// overview snapshot, even if a newly adopted revision has already passed review.
function matchingExportGroups(db: Studio["db"], projectId: string) {
  const matches = db.all<{ number: number }>(`WITH reviewed AS (
    SELECT i.group_number AS number, g.export_id, json_group_array(DISTINCT r.id ORDER BY r.id) AS roots
    ${deliveryRows} AND g.export_id IS NOT NULL AND art.decision='approved'
    GROUP BY i.group_number, g.export_id
  )
  SELECT reviewed.number FROM reviewed JOIN exports e ON e.id=reviewed.export_id AND e.project_id=:project
  WHERE json_extract(e.selection_json, '$.revisionIds')=reviewed.roots
    AND NOT EXISTS (
      SELECT 1 FROM export_entries x LEFT JOIN release_art_reviews review
        ON review.revision_id=x.revision_id AND review.project_id=e.project_id
      WHERE x.export_id=e.id AND review.decision IS NOT 'approved'
    )`, { project: projectId, number: null });
  return new Set(matches.map(match => match.number));
}

export function releaseOverview(studio: Studio, projectId: string, number?: number): ReleaseOverview {
  getProject(studio.db, projectId);
  // Read related progress and locks from one SQLite snapshot.
  return studio.db.transaction(() => {
    const args = { project: projectId };
    const autoRun = studio.db.get<{ auto_run: number }>("SELECT auto_run FROM release_inventories WHERE project_id=:project", args)?.auto_run === 1;
    const rows = items(studio, projectId);
    const index = new Map<number, Item[]>();
    for (const row of rows) {
      if (!index.has(row.group_number)) index.set(row.group_number, []);
      index.get(row.group_number)!.push(row);
    }
    const deadline = cutoff(studio);
    const groups = studio.db.all<GroupRow>(`SELECT g.*, b.state AS batch_state, (${activeBatch}) AS active, (${hasUnassignedSlots}) AS unassigned FROM release_groups g
      LEFT JOIN workspace_batches b ON b.id = g.batch_id WHERE g.project_id=:project ORDER BY g.number`, args)
      .map(row => {
        const progress = counts(index.get(row.number) ?? []);
        const planning = Boolean(row.lock_token && row.lock_at && row.lock_at > deadline);
        let state: ReleaseGroupState = autoRun ? "queued" : "pending";
        if (progress.generated === progress.expected) state = "generated";
        else if (planning) state = "planning";
        else if (row.active) state = "producing";
        else if (row.replan_requested && (!row.error_code || row.next_attempt_at)) state = "queued";
        else if ((row.error_code && !row.next_attempt_at) || row.batch_state === "confirmed" || row.batch_state === "cancelled" ||
            (row.plan_id && !row.batch_id)) state = "blocked";
        return { number: row.number, planId: row.plan_id, batchId: row.batch_id, batchState: row.batch_state ?? null,
          exportId: progress.expected && progress.accepted === progress.expected ? row.export_id : null,
          ...progress, state, error: row.error_code,
          canRetryPlanning: autoRun && state === "blocked" && Boolean(row.error_code || row.unassigned) };
      });
    if (groups.some(group => group.exportId)) {
      const matching = matchingExportGroups(studio.db, projectId);
      for (const group of groups) if (!matching.has(group.number)) group.exportId = null;
    }
    const selected = number === undefined ? undefined : index.get(number);
    return { autoRun, counts: counts(rows), groups, detail: selected ? { number: number!, items: selected.map(row => ({
      key: row.key, name: row.name, required: row.required, generated: row.generated, accepted: row.accepted,
      blocked: row.blocked > 0, rework: row.rework > 0,
    })) } : null };
  }, "deferred");
}

export function revisionSetRelease(db: Studio["db"], projectId: string) {
  const active=db.get<{id:string;epoch:number;total:number;digest:string}>(`SELECT h.active_id AS id,h.epoch,
    json_extract(s.manifest_json,'$.visible') AS total,json_extract(s.manifest_json,'$.packageDigest') AS digest
    FROM revision_set_heads h JOIN revision_sets s ON h.active_id=s.id AND s.project_id=h.project_id
    WHERE h.project_id=:project`,{project:projectId});
  return active ? {...active, downloadUrl:"/api/v1/projects/"+projectId+"/revision-sets/"+active.id+"/download"}:undefined;
}

export function releaseManifest(studio: Studio, projectId: string) {
  return studio.db.transaction(() => manifestSnapshot(studio, projectId), "deferred");
}

function manifestSnapshot(studio: Studio, projectId: string) {
  const overview = releaseOverview(studio, projectId);
  const rows = items(studio, projectId);
  const revisions = studio.db.all<{ key: string; slotId: string; revisionId: string }>(`SELECT i.key,s.slot_id AS slotId,r.id AS revisionId
    ${deliveryRows} AND art.decision='approved' ORDER BY i.ordinal,s.slot_id`, { project: projectId, number: null });
  const byKey = new Map<string, { slotId: string; revisionId: string }[]>();
  for (const { key, slotId, revisionId } of revisions) {
    const group = byKey.get(key) ?? [];
    group.push({ slotId, revisionId });
    byKey.set(key, group);
  }
  return { projectId, revisionSet:revisionSetRelease(studio.db,projectId), autoRun: overview.autoRun, counts: overview.counts, groups: overview.groups,
    items: rows.map(row => ({ ...row, approvedRevisions: byKey.get(row.key) ?? [] })) };
}

export function readArtReview(studio: Studio, projectId: string, revisionId: string) {
  getRevision(studio.db, projectId, revisionId);
  const row = studio.db.get<{ decision: ArtReviewInput["decision"]; scores_json: string; note: string; updated_at: string }>(
    "SELECT * FROM release_art_reviews WHERE project_id=:project AND revision_id=:id", { project: projectId, id: revisionId });
  return row ? { decision: row.decision, scores: JSON.parse(row.scores_json) as ArtReviewInput["scores"], note: row.note, updatedAt: row.updated_at } : null;
}

export function saveArtReview(studio: Studio, projectId: string, revisionId: string, input: ArtReviewInput) {
  const result = studio.db.transaction(() => {
    const revision = getRevision(studio.db, projectId, revisionId);
    const asset = getAsset(studio.db, projectId, revision.assetId);
    if (asset.archivedAt || revision.status !== "approved" || asset.approvedRevisionId !== revision.id) {
      throw new DomainFailure("revision_conflict", "Review the currently adopted technical revision.");
    }
    const report = revision.technicalReport as { spec?: { form?: string }; preview?: { kind?: string } } | null;
    const clip = report?.spec?.form === "clip" || report?.preview?.kind === "animation";
    if (clip && (input.scores.motion === undefined || input.scores.impact === undefined)) {
      throw new DomainFailure("validation_failed", "Animation reviews require motion and impact ratings.");
    }
    if (input.decision === "approved" && Object.values(input.scores).some(value => value < 4)) {
      throw new DomainFailure("validation_failed", "Release approval requires at least 4/5 on each criterion.");
    }
    studio.db.run(`INSERT INTO release_art_reviews VALUES (:id,:project,:decision,:scores,:note,:at)
      ON CONFLICT(revision_id) DO UPDATE SET decision=excluded.decision,scores_json=excluded.scores_json,note=excluded.note,updated_at=excluded.updated_at`,
    { id: revisionId, project: projectId, decision: input.decision, scores: JSON.stringify(input.scores), note: input.note, at: iso(studio.clock.now()) });
    return readArtReview(studio, projectId, revisionId);
  });
  observe("release.art_reviewed", { revisionId, outcome: input.decision === "approved" ? "passed" : "blocked" });
  return result;
}

export async function exportReleaseGroup(studio: Studio, projectId: string, number: number) {
  try {
    const result = await enqueueReviewedGroup(studio, projectId, number);
    observe("release.export_queued", { group: number, exportId: result.export.id,
      slots: result.export.revisionIds.length, created: result.created });
    return result;
  } catch (error) {
    // Log outside the transaction so a rejected selection does not roll back its own diagnostic.
    const details = error instanceof DomainFailure ? error.details : undefined;
    observe("release.export_blocked", { group: number, expected: details?.expected, completed: details?.accepted,
      outcome: "blocked", code: errorCode(error) });
    throw error;
  }
}

async function enqueueReviewedGroup(studio: Studio, projectId: string, number: number) {
  function selection() {
    const progress = counts(items(studio, projectId, number));
    if (!progress.expected || progress.accepted !== progress.expected) {
      throw new DomainFailure("coverage_incomplete", "Every required asset and revision in this group must pass art review.",
        { expected: progress.expected, accepted: progress.accepted });
    }
    return [...new Set(studio.db.all<{ id: string }>(`SELECT r.id ${deliveryRows} AND art.decision='approved' ORDER BY r.id`,
      { project: projectId, number }).map(row => row.id))];
  }
  const revisionIds = studio.db.transaction(selection, "deferred");
  const preflight = await previewDelivery(studio, projectId, { revisionIds });
  if (!preflight.digest || preflight.partitions.length !== 1) {
    throw new DomainFailure("coverage_incomplete", "The approved release package did not pass file and dependency verification.");
  }
  return studio.db.transaction(() => {
    if (canonicalDigest(revisionIds) !== canonicalDigest(selection())) throw new DomainFailure("revision_conflict", "The approved release revisions changed.");
    const closure = preflight.partitions[0]!.manifest.entries.map(entry => entry.revisionId);
    const extra = studio.db.get(`SELECT value FROM json_each(:ids) WHERE NOT EXISTS (
      SELECT 1 FROM release_art_reviews WHERE project_id=:project AND revision_id=value AND decision='approved')`,
      { ids: JSON.stringify(closure), project: projectId });
    if (extra) throw new DomainFailure("coverage_incomplete", "A frozen dependency revision is missing release art approval.");
    const result = requestExport(studio, projectId, { revisionIds, profile: "portable-v1" });
    studio.db.run("UPDATE release_groups SET export_id=:id WHERE project_id=:project AND number=:number",
      { id: result.export.id, project: projectId, number });
    return result;
  });
}

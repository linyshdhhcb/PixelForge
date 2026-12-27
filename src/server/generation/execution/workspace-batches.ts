import { deliveryMismatch, registeredDelivery } from "../delivery-integrity";
import { activeAttempt, batchExecutionTiming, executionColumns, jobExecutionTiming, type JobExecutionRow } from "../../jobs/execution-time";
import type { z } from "zod";
import { PROJECT_VARIANT_LIMIT, type PlanIR, type PlanSlot, type SlotOutput } from "@/contracts/asset-plan";
import type { BatchSelection } from "@/contracts/project-workspace";
import { canonicalDigest } from "@/domain/canonical-json";
import { getProject } from "../../catalog/catalog";
import type { Db } from "../../db/connection";
import { DomainFailure, toDomainError } from "../../errors";
import type { WorkerDeps } from "../../jobs/context";
import type { JobRow } from "../../jobs/queue";
import { assertRetryBudget, remainingRetryBudget } from "../../jobs/retry-budget";
import { currentObservation, newTraceId, observe } from "../../observability";
import { assertVoxelAccess } from "../../voxel-access";
import { executionById } from "../../runtime-settings";
import { iso, newId, parseJson } from "../../util";
import { AssetRunRequest, lookupAssetPlan, requestPlanRun, resolvePlanSelection, type SlotCheckpoint } from "../planning/asset-harness";

interface Chunk {
  planId: string;
  digest: string;
  slotIds: string[];
  external: Record<string, number>;
  upstreamJobs?: Record<string, string>;
  modelRuns: number;
  outputBytes: number;
}

interface Snapshot {
  styleRevisionId: string;
  executionId: string | null;
  selections: { planId: string; slotIds: string[] }[];
  logical: { id: string; planId: string; slot: PlanSlot; automatic: boolean; ordinal: number }[];
  chunks: Chunk[];
  estimatedModelRuns: number;
  reservedModelRuns: number;
  reservedBytes: number;
  entireProject?: boolean;
}

interface BatchRow {
  id: string;
  project_id: string;
  digest: string;
  snapshot_json: string;
  state: "draft" | "confirmed" | "cancelled";
  public_proxy: number;
  trace_id: string;
  last_error_json: string | null;
  created_at: string;
  confirmed_at: string | null;
  concurrency_peak: number;
}

function variantLimit(max: number) { return Math.min(24, max); }
export function planSetBatches<T extends {batch?:number}>(work:T[]) {
  const groups:T[][]=[];
  const size=variantLimit(8);
  for(let i=0;i<work.length;i+=size){
    const group=work.slice(i,i+size);
    groups.push(group);
    for(const change of group)change.batch=groups.length;
  }
  return groups;
}

function rowFor(db: Db, projectId: string, batchId: string) {
  const row = db.get<BatchRow>("SELECT * FROM workspace_batches WHERE id = :id AND project_id = :project",
    { id: batchId, project: projectId });
  if (!row) throw new DomainFailure("not_found", "Production batch not found in this project.");
  return row;
}

function jobsFor(db: Db, batchId: string) {
  return db.all<{ ordinal: number; state: string; stage: string; error_json: string | null; batch_resume: number } &
    Pick<JobRow, "id" | "project_id" | "request_json" | "additional_model_runs"> & JobExecutionRow>(
    `SELECT b.ordinal, j.id, j.state, j.stage, j.error_json, j.batch_resume, j.project_id, j.request_json, j.additional_model_runs, ${executionColumns}
      FROM workspace_batch_jobs b JOIN jobs j ON j.id = b.job_id ${activeAttempt}
      WHERE b.batch_id = :id ORDER BY b.ordinal`, { id: batchId });
}

export function upstreamReady(ids: readonly string[], available:(id:string)=>boolean) {
  return ids.every(available);
}

function nextChunk(db: Db, snapshot: Snapshot, jobs: ReturnType<typeof jobsFor>) {
  const owners = new Map(jobs.map(job => [job.ordinal, job]));
  const published = new Set(db.all<{ job_id: string; part_key: string }>(`SELECT p.job_id, p.part_key FROM job_parts p
    JOIN asset_revisions r ON r.id=json_extract(p.processed_json,'$.output.revisionId') AND r.status='approved'
    JOIN assets a ON a.id=r.asset_id AND a.archived_at IS NULL
    WHERE p.job_id IN (SELECT value FROM json_each(:ids)) AND p.remote_state='completed' AND p.error_json IS NULL`,
    { ids: JSON.stringify(jobs.map(job => job.id)) }).map(p => p.job_id + "/" + p.part_key));
  return snapshot.logical.find(item => item.ordinal >= 0 && !owners.has(item.ordinal) &&
    upstreamReady(item.slot.dependencies, dep => {
      const chunk = snapshot.chunks[item.ordinal]!;
      if (chunk.upstreamJobs?.[dep]) return true;
      const ordinal = chunk.external[dep];
      return ordinal !== undefined && published.has(owners.get(ordinal)?.id + "/" + dep);
    }))?.ordinal ?? -1;
}

function summaryState(db: Db, row: BatchRow, jobs: ReturnType<typeof jobsFor>, snapshot: Snapshot) {
  if (row.state !== "confirmed") return row.state;
  if (jobs.some(job => job.state === "queued" || job.state === "running")) return "running";
  if (!row.last_error_json && jobs.length < snapshot.chunks.length && nextChunk(db, snapshot, jobs) >= 0) return "queued";
  if (snapshot.logical.some(item => item.ordinal < 0) && jobs.length === snapshot.chunks.length) return "blocked";
  if (jobs.some(job => job.batch_resume > 0)) return "queued";
  if (row.last_error_json || jobs.some(job => ["failed", "needs_attention", "cancelled"].includes(job.state))) return "blocked";
  return jobs.length === snapshot.chunks.length ? "succeeded" : "blocked";
}

export function readBatch(db: Db, projectId: string, batchId: string) {
  const row = rowFor(db, projectId, batchId);
  const snapshot = JSON.parse(row.snapshot_json) as Snapshot;
  const jobs = jobsFor(db, batchId);
  const stopped = jobs.filter(job => ["cancelled", "failed", "needs_attention"].includes(job.state));
  const chargeRisk = db.all<{job_id: string; part_key: string}>(`SELECT job_id,part_key FROM job_parts
    WHERE job_id IN (SELECT value FROM json_each(:ids)) AND remote_state IN ('sending','uncertain')`,
    { ids: JSON.stringify(stopped.map(job => job.id)) });
  const state = summaryState(db, row, jobs, snapshot);
  return {
    execution: batchExecutionTiming(jobs, state),
    concurrencyPeak: row.concurrency_peak, retryableJobIds: stopped.map(job => job.id), chargeRisk,
    retryBudgets: stopped.flatMap(job => {
      const budget = remainingRetryBudget(db, job);
      return budget ? [{ jobId: job.id, ...budget }] : [];
    }),
    id: row.id, digest: row.digest, traceId: row.trace_id, createdAt: row.created_at, confirmedAt: row.confirmed_at,
    state, error: parseJson(row.last_error_json), snapshot,
    jobs: jobs.map(job => ({ ordinal: job.ordinal, id: job.id, state: job.state, stage: job.stage, execution: jobExecutionTiming(job), error: parseJson(job.error_json) })),
  };
}

export function listBatches(db: Db, projectId: string, drafts = true) {
  getProject(db, projectId);
  return db.all<BatchRow>(`SELECT * FROM workspace_batches WHERE project_id = :project
    AND (:drafts = 1 OR state <> 'draft') ORDER BY created_at DESC, rowid DESC LIMIT 30`,
    { project: projectId, drafts: drafts ? 1 : 0 }).map(row => {
    const snapshot = JSON.parse(row.snapshot_json) as Snapshot;
    const jobs = jobsFor(db, row.id);
    const state = summaryState(db, row, jobs, snapshot);
    return { id: row.id, createdAt: row.created_at, state, execution: batchExecutionTiming(jobs, state),
      count: snapshot.logical.length, planIds: snapshot.selections.map(item => item.planId) };
  });
}

function assertRequiredCoverage(plan: PlanIR, included: ReadonlySet<string>) {
  const missing = plan.slots.filter(slot => slot.requirement === "required" && !included.has(slot.id));
  if (missing.length) {
    throw new DomainFailure("coverage_incomplete", "An entire-project batch must include every required variant.",
      { missingCount: missing.length, slotId: missing[0]!.id });
  }
}

export function createBatch(studio: WorkerDeps, projectId: string, input: z.infer<typeof BatchSelection>, publicProxy: boolean,
    upstreamJobs: Readonly<Record<string, string>> = {}) {
  getProject(studio.db, projectId);
  const selections = [...input.selections].sort((a, b) => a.planId.localeCompare(b.planId));
  if (new Set(selections.map(item => item.planId)).size !== selections.length) {
    throw new DomainFailure("validation_failed", "Select each source plan once.");
  }

  const chunks: Chunk[] = [];
  let estimatedModelRuns = 0;
  const logical: Snapshot["logical"] = [];
  const logicalIds = new Set<string>();
  let styleRevisionId: string | undefined;
  let executionId: string | null = null;

  for (const selection of selections) {
    const { view, slots } = resolvePlanSelection(studio.db, projectId, selection, upstreamJobs);
    const { plan } = view;
    if (styleRevisionId && (styleRevisionId !== plan.styleRevisionId || executionId !== view.executionId || !executionId)) {
      throw new DomainFailure("revision_conflict", "Source plans must use the same frozen style and execution settings.");
    }
    styleRevisionId = plan.styleRevisionId;
    executionId = view.executionId;
    if (executionId) executionById(studio, executionId, publicProxy);
    if (slots.some(slot => slot.spec.voxel)) assertVoxelAccess(publicProxy, !("attempt" in studio));

    const requiredSlots = input.entireProject ? plan.slots.filter(slot => slot.requirement === "required") : [];
    const byId = new Map(plan.slots.map(slot => [slot.id, slot]));
    const requested = new Set(selection.slotIds);
    const owners = new Map<string, number>();
    const maxVariants = variantLimit(plan.budget.maxVariants);
    const newChunk = (): Chunk => ({ planId: selection.planId, digest: plan.digest, slotIds: [], external: {}, modelRuns: 0, outputBytes: 0 });
    let chunk = newChunk();
    function reserve() {
      if (!chunk.slotIds.length) return;
      estimatedModelRuns += chunk.modelRuns;
      chunk.modelRuns = Math.min(plan.budget.maxModelRuns, chunk.modelRuns * 2);
      chunks.push(chunk);
    }
    for (const slot of slots) {
      const engine = slot.engine!;
      if (engine.modelRuns > plan.budget.maxModelRuns || engine.outputBytes > plan.budget.maxOutputBytes) {
        throw new DomainFailure("budget_exceeded", "A variant exceeds its plan budget. Replan the variant.", { slotId: slot.id });
      }
      if (chunk.slotIds.length >= maxVariants || chunk.modelRuns + engine.modelRuns > plan.budget.maxModelRuns ||
          chunk.outputBytes + engine.outputBytes > plan.budget.maxOutputBytes) {
        reserve();
        chunk = newChunk();
      }
      const id = `${slot.spec.profile}/${slot.id}`;
      if (logicalIds.has(id)) {
        throw new DomainFailure("validation_failed", "Selected plans overlap on a logical variant. Select one version of that variant.", { slotId: slot.id });
      }
      logicalIds.add(id);
      const ordinal = chunks.length;
      for (const dependency of slot.dependencies) {
        const source = upstreamJobs[dependency];
        if (source) {
          upstreamOutput(studio.db, projectId, source, selection.planId, byId.get(dependency));
          (chunk.upstreamJobs ??= {})[dependency] = source;
          continue;
        }
        const owner = owners.get(dependency);
        if (owner === undefined) throw new DomainFailure("coverage_incomplete", "The plan dependency order is invalid.");
        if (owner !== ordinal) chunk.external[dependency] = owner;
      }
      owners.set(slot.id, ordinal);
      logical.push({ id, planId: selection.planId, slot, ordinal, automatic: !requested.has(slot.id) });
      chunk.slotIds.push(slot.id);
      chunk.modelRuns += engine.modelRuns;
      chunk.outputBytes += engine.outputBytes;
    }
    reserve();
    for (const slot of requiredSlots.filter(slot => !slot.engine || slot.blockedBy.length)) {
      const id = `${slot.spec.profile}/${slot.id}`;
      if (logicalIds.has(id)) throw new DomainFailure("validation_failed", "Selected plans overlap on a required variant.", { slotId: slot.id });
      logicalIds.add(id);
      logical.push({ id, planId: selection.planId, slot, ordinal: -1, automatic: false });
    }
    if (input.entireProject) assertRequiredCoverage(plan,
      new Set(logical.filter(item => item.planId === selection.planId).map(item => item.slot.id)));
  }
  if (!styleRevisionId || !chunks.length || logical.length > PROJECT_VARIANT_LIMIT) {
    throw new DomainFailure("budget_exceeded", "The batch exceeds the project variant or production run limit.");
  }
  if (publicProxy && chunks.length > 1) throw new DomainFailure("capability_missing", "Multi-run batches are available in the local workspace.");
  const snapshot: Snapshot = {
    styleRevisionId, executionId, chunks, logical,
    ...(input.entireProject && { entireProject: true }),
    selections: selections.map(item => ({ planId: item.planId, slotIds: [...new Set(item.slotIds)].sort() })),
    estimatedModelRuns,
    reservedModelRuns: chunks.reduce((sum, chunk) => sum + chunk.modelRuns, 0),
    reservedBytes: chunks.reduce((sum, chunk) => sum + Math.max(1024, chunk.outputBytes), 0),
  };
  const digest = canonicalDigest(snapshot);
  const id = newId("bat");
  const row = studio.db.transaction(() => {
    studio.db.run(`INSERT INTO workspace_batches (id, project_id, digest, snapshot_json, state, public_proxy, trace_id, created_at)
      VALUES (:id, :project, :digest, :snapshot, 'draft', :publicProxy, :trace, :now)
      ON CONFLICT(project_id, digest) DO NOTHING`,
    { id, project: projectId, digest, snapshot: JSON.stringify(snapshot), publicProxy: publicProxy ? 1 : 0,
      trace: currentObservation()?.fields.traceId ?? newTraceId(), now: iso(studio.clock.now()) });
    return studio.db.get<{ id: string }>("SELECT id FROM workspace_batches WHERE project_id = :p AND digest = :d", { p: projectId, d: digest })!;
  });
  return readBatch(studio.db, projectId, row.id);
}

function assertBatchAccess(studio: WorkerDeps, row: BatchRow, publicProxy: boolean) {
  if (!publicProxy) return;
  const snapshot = JSON.parse(row.snapshot_json) as Snapshot;
  if (!row.public_proxy || snapshot.chunks.length > 1) throw new DomainFailure("capability_missing", "This batch requires the local workspace.");
  if (snapshot.executionId) executionById(studio, snapshot.executionId, true);
}

export function confirmBatch(studio: WorkerDeps, projectId: string, batchId: string, digest: string, publicProxy: boolean, authorizedStyleRevisionId?: string) {
  studio.db.transaction(() => {
    const row = rowFor(studio.db, projectId, batchId);
    assertBatchAccess(studio, row, publicProxy);
    if (row.digest !== digest || row.state === "cancelled") throw new DomainFailure("revision_conflict", "Preview the current batch before confirming.");
    if (row.state === "confirmed") return;
    const snapshot = JSON.parse(row.snapshot_json) as Snapshot;
    if (snapshot.logical.some(item => item.slot.spec.voxel)) assertVoxelAccess(publicProxy, !("attempt" in studio));
    if (snapshot.entireProject) {
      for (const selection of snapshot.selections) {
        const { plan } = lookupAssetPlan(studio.db, projectId, selection.planId);
        assertRequiredCoverage(plan, new Set(snapshot.logical.filter(item => item.planId === selection.planId).map(item => item.slot.id)));
      }
    }
    const styleRevisionId = authorizedStyleRevisionId ?? getProject(studio.db, projectId).activeStyleRevisionId;
    if (styleRevisionId !== snapshot.styleRevisionId) {
      throw new DomainFailure("revision_conflict", "The active style changed. Replan and preview the new scope.");
    }
    studio.db.run("UPDATE workspace_batches SET state = 'confirmed', confirmed_at = :now WHERE id = :id",
      { id: batchId, now: iso(studio.clock.now()) });
    observe("batch.confirmed", { batchId, slots: snapshot.logical.length, modelRuns: snapshot.reservedModelRuns, outputBytes: snapshot.reservedBytes });
  });
  attemptSchedule(studio, batchId);
  return readBatch(studio.db, projectId, batchId);
}

function scheduleBatch(studio: WorkerDeps, batchId: string) {
  studio.db.transaction(() => {
    const db = studio.db;
    const row = db.get<BatchRow>("SELECT * FROM workspace_batches WHERE id = :id AND state = 'confirmed'", { id: batchId });
    if (!row || row.last_error_json) return;
    const snapshot = JSON.parse(row.snapshot_json) as Snapshot;
    const jobs = jobsFor(db, batchId);
    const active = jobs.filter(job => job.state === "running" || job.state === "queued").length;
    const ordinal = active >= studio.config.generationConcurrency + 1 ? -1 : nextChunk(db, snapshot, jobs);
    const chunk = snapshot.chunks[ordinal];
    if (!chunk) {
      db.run("UPDATE workspace_batches SET schedule_dirty=0 WHERE id=:id", { id: batchId });
      return;
    }
    const jobsByOrdinal = new Map(jobs.map(job => [job.ordinal, job.id]));
    const upstreamJobs: Record<string,string> = { ...chunk.upstreamJobs };
    for (const [slotId, ordinal] of Object.entries(chunk.external)) {
      const jobId = jobsByOrdinal.get(ordinal);
      if (jobId) upstreamJobs[slotId] = jobId;
    }
    const { job } = requestPlanRun(studio, row.project_id, chunk, `batch:${batchId}:${ordinal}`, Boolean(row.public_proxy),
      { upstreamJobs, upstreamOrdinals: chunk.external, batchId, outputBytes: Math.max(1024, chunk.outputBytes), traceId: row.trace_id });
    db.run("INSERT INTO workspace_batch_jobs (batch_id, project_id, ordinal, job_id) VALUES (:batch, :p, :ordinal, :job)",
      { batch: batchId, p: row.project_id, ordinal, job: job.id });
  });
}

function attemptSchedule(studio: WorkerDeps, batchId: string) {
  try {
    scheduleBatch(studio, batchId);
  } catch (error) {
    const failure = toDomainError(error);
    if (failure.code === "budget_exceeded" && failure.message === "The trial job queue is full") return;
    studio.db.run("UPDATE workspace_batches SET last_error_json = :error WHERE id = :id AND state = 'confirmed'",
      { id: batchId, error: JSON.stringify(failure.toJSON()) });
    const row = studio.db.get<BatchRow>("SELECT * FROM workspace_batches WHERE id = :id", { id: batchId });
    if (row) studio.telemetry.write("system", "job.failed", { projectId: row.project_id, traceId: row.trace_id },
      { batchId, code: failure.code, stage: "prepare" }, "error");
  }
}

export function scheduleWorkspaceBatches(studio: WorkerDeps) {
  for (const job of studio.db.all<{id:string;project_id:string;batch_resume:number}>(`SELECT j.id,j.project_id,j.batch_resume FROM jobs j
    JOIN workspace_batch_jobs x ON x.job_id=j.id JOIN workspace_batches b ON b.id=x.batch_id
    WHERE j.batch_resume>0 AND b.state='confirmed' ORDER BY j.updated_at LIMIT 16`)) {
    try {
      studio.db.transaction(() => {
        const pending = studio.db.get<{batch_resume:number}>(`SELECT j.batch_resume FROM jobs j
          JOIN workspace_batch_jobs x ON x.job_id=j.id JOIN workspace_batches b ON b.id=x.batch_id
          WHERE j.id=:id AND b.state='confirmed' AND j.batch_resume>0`, { id:job.id });
        if (pending) studio.queue.retry(job.project_id, job.id, { acknowledgePossibleCharge:pending.batch_resume===2, resumeCancelled:true });
      });
    }
    catch (error) {
      const issue = toDomainError(error);
      if (issue.details?.reason === "model_run_budget_exhausted") {
        studio.db.run("UPDATE jobs SET batch_resume=0 WHERE id=:id", { id: job.id });
        studio.telemetry.write("worker", "job.retry_blocked", { projectId: job.project_id, jobId: job.id, traceId: newTraceId() },
          { code: issue.code, reason: issue.details.reason, modelRuns: issue.details.additionalModelRuns }, "warn");
        continue;
      }
      if (issue.code === "budget_exceeded") break;
      throw error;
    }
  }
  const pending = studio.db.all<{ id: string }>(`SELECT b.id FROM workspace_batches b
    WHERE b.state = 'confirmed' AND b.last_error_json IS NULL AND b.schedule_dirty=1
      AND json_array_length(b.snapshot_json, '$.chunks') > (SELECT COUNT(*) FROM workspace_batch_jobs j WHERE j.batch_id = b.id)
    ORDER BY b.scheduled_at IS NOT NULL, b.scheduled_at, b.confirmed_at, b.id LIMIT 16`);
  for (const batch of pending) {
    attemptSchedule(studio, batch.id);
    studio.db.run("UPDATE workspace_batches SET scheduled_at = :now WHERE id=:id", { now: iso(studio.clock.now()), id: batch.id });
  }
}

export function changeBatch(studio: WorkerDeps, projectId: string, batchId: string, action: "cancel" | "retry", publicProxy: boolean,
    acknowledgePossibleCharge = false, jobIds?: string[], additionalModelRuns = 0) {
  studio.db.transaction(() => {
    const row = rowFor(studio.db, projectId, batchId);
    assertBatchAccess(studio, row, publicProxy);
    const jobs = jobsFor(studio.db, batchId);
    const selected = jobIds && new Set(jobIds);
    if (selected && (action !== "retry" || !selected.size || [...selected].some(id => !jobs.some(job => job.id === id)))) {
      throw new DomainFailure("validation_failed", "Select stopped jobs from this batch to resume.");
    }
    if (row.state === "draft" || (action === "cancel" && row.state !== "confirmed")) {
      throw new DomainFailure("validation_failed", "Confirm the batch before changing production state.");
    }
    if (action === "cancel") {
      if (additionalModelRuns) throw new DomainFailure("validation_failed", "Cancellation cannot allocate model calls.");
      if (summaryState(studio.db, row, jobs, JSON.parse(row.snapshot_json) as Snapshot) === "succeeded") {
        throw new DomainFailure("validation_failed", "This batch has already finished.");
      }
      studio.db.run("UPDATE workspace_batches SET state = 'cancelled' WHERE id = :id", { id: batchId });
      studio.db.run("UPDATE jobs SET batch_resume=0 WHERE id IN (SELECT job_id FROM workspace_batch_jobs WHERE batch_id=:id)", { id: batchId });
      for (const job of jobs) if (["queued", "running", "needs_attention"].includes(job.state)) studio.queue.requestCancel(projectId, job.id);
    } else {
      const failed = jobs.filter(job => (!selected || selected.has(job.id)) && ["cancelled", "failed", "needs_attention"].includes(job.state));
      if (selected && selected.size !== failed.length) throw new DomainFailure("revision_conflict", "A selected job is no longer stopped.");
      if (row.state === "cancelled" && jobs.some(job => job.state === "running")) {
        throw new DomainFailure("validation_failed", "Wait for the worker to acknowledge cancellation before resuming.");
      }
      if (!failed.length && !row.last_error_json && row.state !== "cancelled") {
        throw new DomainFailure("validation_failed", "No stopped run is available to retry.");
      }
      const budgets = failed.map(job => ({ job, additional: remainingRetryBudget(studio.db, job)?.additional ?? 0 }));
      assertRetryBudget(budgets.reduce((sum, item) => sum + item.additional, 0), additionalModelRuns);
      for (const { job, additional } of budgets) {
        const risk = studio.queue.parts(job.id).some(part => ["sending","uncertain"].includes(part.remote_state));
        if (risk && !acknowledgePossibleCharge) throw new DomainFailure("submission_uncertain", "Confirm possibly charged submissions before retrying.", { jobId: job.id });
        try { studio.queue.retry(projectId, job.id, { acknowledgePossibleCharge, resumeCancelled: true, additionalModelRuns: additional }); }
        catch (error) {
          const issue = toDomainError(error);
          if (issue.code !== "budget_exceeded" || issue.details?.limit === undefined) throw error;
          studio.db.run("UPDATE jobs SET batch_resume=:resume,additional_model_runs=additional_model_runs+:additional WHERE id=:id",
            { resume: acknowledgePossibleCharge ? 2 : 1, additional, id: job.id });
        }
      }
      studio.db.run("UPDATE workspace_batches SET last_error_json = NULL, schedule_dirty=1, state = 'confirmed' WHERE id = :id", { id: batchId });
    }
  });
  observe("batch.changed", { batchId, outcome: action === "retry" ? "started" : "cancelled", modelRuns: additionalModelRuns });
  if (action === "retry") attemptSchedule(studio, batchId);
  return readBatch(studio.db, projectId, batchId);
}

export function upstreamOutput(db: Db, projectId: string, sourceJobId: string, planId: string, slot: PlanSlot | undefined): SlotOutput {
  if (!slot) throw new DomainFailure("coverage_incomplete", "The dependency is missing from the frozen plan.");
  const slotId = slot.id;
  const row = db.get<{ request_json: string; processed_json: string | null }>(`SELECT j.request_json, p.processed_json
    FROM jobs j JOIN job_parts p ON p.job_id = j.id WHERE j.id = :job AND j.project_id = :project
    AND p.part_key = :slot AND p.remote_state = 'completed' AND p.error_json IS NULL`, { job: sourceJobId, project: projectId, slot: slotId });
  const input = AssetRunRequest.safeParse(parseJson(row?.request_json));
  const output = parseJson<SlotCheckpoint>(row?.processed_json)?.output;
  const registered = output && registeredDelivery(db, projectId, output);
  if (!input.success || !input.data.slots.includes(slotId) || !output || !registered) {
    throw new DomainFailure("coverage_incomplete", "The frozen upstream variant has no approved output.", { slotId });
  }
  const reason = deliveryMismatch(slot, output);
  if (reason) throw new DomainFailure("coverage_incomplete", "Upstream delivery differs from its specification.", { slotId, reason });
  if (input.data.planId !== planId) {
    const source = lookupAssetPlan(db, projectId, input.data.planId);
    const target = lookupAssetPlan(db, projectId, planId);
    const digest = source.plan.slots.find(slot => slot.id === slotId)?.digest;
    if (!digest || target.plan.slots.find(slot => slot.id === slotId)?.digest !== digest ||
        source.executionId !== target.executionId || source.locale !== target.locale) {
      throw new DomainFailure("coverage_incomplete", "The approved upstream output does not match the frozen specification.", { slotId });
    }
  }
  return output;
}

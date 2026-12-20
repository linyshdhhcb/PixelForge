import type { PlanIR } from "@/contracts/asset-plan";
import type { Db } from "../db/connection";
import type { readBatch } from "../generation/execution/workspace-batches";
import { activeAttempt, batchExecutionTiming, executionColumns, jobExecutionTiming, type JobExecutionRow } from "../jobs/execution-time";
import { parseJson } from "../util";

type Snapshot = ReturnType<typeof readBatch>["snapshot"];
type LogicalSlot = Snapshot["logical"][number];
type Source = LogicalSlot & { batchId: string | null; cancelled: boolean };

export function readReleaseWorkspace(db: Db, projectId: string, allBatches = false) {
  const args = { project: projectId };
  const slots = db.all<{ slot_id: string; batch_id: string | null; plan_id: string | null }>(`SELECT s.slot_id,s.batch_id,g.plan_id
    FROM release_items i JOIN release_slots s ON s.project_id=i.project_id AND s.item_key=i.key
    JOIN release_groups g ON g.project_id=i.project_id AND g.number=i.group_number
    WHERE i.project_id=:project ORDER BY i.ordinal,s.rowid`, args);
  const batches = db.all<{ id: string; state: string; snapshot_json: string; dirty: number; hasError: number }>(`SELECT b.id,b.state,b.snapshot_json,
    (b.last_error_json IS NOT NULL) AS hasError,
    (b.state='confirmed' AND b.schedule_dirty=1 AND b.last_error_json IS NULL) AS dirty
    FROM workspace_batches b WHERE b.project_id=:project AND ((:allBatches = 1 AND b.state <> 'draft') OR b.id IN (
      SELECT g.batch_id FROM release_groups g WHERE g.project_id=:project
      UNION SELECT s.batch_id FROM release_slots s WHERE s.project_id=:project
    )) ORDER BY b.rowid`, { ...args, allBatches: Number(allBatches) });
  const batchesById = new Map(batches.map(batch => {
    const snapshot = JSON.parse(batch.snapshot_json) as Snapshot;
    return [batch.id, { ...batch, chunks: snapshot.chunks.length,
      entries: snapshot.logical, logical: new Map(snapshot.logical.map(entry => [entry.slot.id, entry])) }];
  }));
  const rows = db.all<{ id: string; batchId: string; ordinal: number; state: string; stage: string; error_json: string | null; batch_resume: number } & JobExecutionRow>(`
    SELECT j.id,w.batch_id AS batchId,w.ordinal,j.state,j.stage,j.error_json,j.batch_resume,${executionColumns}
    FROM workspace_batch_jobs w JOIN jobs j ON j.id=w.job_id ${activeAttempt}
    WHERE w.project_id=:project AND w.batch_id IN (SELECT value FROM json_each(:batches)) ORDER BY j.created_at,j.rowid`,
  { ...args, batches: JSON.stringify(batches.map(batch => batch.id)) });
  const jobs = rows.map(row => ({ id: row.id, batchId: row.batchId, ordinal: row.ordinal, state: row.state, stage: row.stage,
    error: parseJson(row.error_json), execution: jobExecutionTiming(row) }));
  const scheduled = new Map<string, number>();
  for (const job of jobs) scheduled.set(job.batchId, (scheduled.get(job.batchId) ?? 0) + 1);
  const awaitingProduction = [...batchesById.values()].some(batch => batch.dirty && batch.chunks > (scheduled.get(batch.id) ?? 0));
  if (allBatches) {
    // Ordinary workbench appends have no release inventory. Preserve the source
    // batch and plan even when independent prompts reuse a slot name.
    const logical: Source[] = [];
    for (const batch of batchesById.values()) {
      for (const entry of batch.entries) {
        logical.push({ ...entry, id: batch.id + "/" + entry.id, batchId: batch.id, cancelled: batch.state === "cancelled" });
      }
    }
    const running = rows.some(job => job.batch_resume > 0 || ["queued", "running"].includes(job.state)) ||
      awaitingProduction;
    const prompts = db.all<{prompt: string}>(`SELECT prompt FROM asset_plans WHERE project_id=:project
      AND id IN (SELECT value FROM json_each(:plans)) AND prompt IS NOT NULL ORDER BY rowid`,
      { ...args, plans: JSON.stringify([...new Set(logical.map(item => item.planId))]) });
    return { jobs, logical, running, brief: prompts.map(item => item.prompt).join("\n\n"), recoveryBatches: [],
      execution: batchExecutionTiming(rows, running ? "running" : "succeeded") };
  }
  const unresolvedPlans = new Set(slots.flatMap(row => !row.batch_id && row.plan_id ? [row.plan_id] : []));
  const plans = db.all<{ id: string; plan_json: string }>(`SELECT id,plan_json FROM asset_plans
    WHERE project_id=:project AND id IN (SELECT value FROM json_each(:plans))`, { ...args, plans: JSON.stringify([...unresolvedPlans]) });
  const plansById = new Map(plans.map(row => [row.id, new Map((JSON.parse(row.plan_json) as PlanIR).slots.map(slot => [slot.id, slot]))]));
  const logical: Source[] = [];
  for (const row of slots) {
    const batch = row.batch_id && batchesById.get(row.batch_id);
    const entry = batch ? batch.logical.get(row.slot_id) : undefined;
    if (batch && entry) {
      logical.push({ ...entry, batchId: batch.id, cancelled: batch.state === "cancelled" });
    } else if (!row.batch_id && row.plan_id) {
      const slot = plansById.get(row.plan_id)?.get(row.slot_id);
      if (slot) logical.push({ id: slot.id, slot, planId: row.plan_id, ordinal: -1, automatic: false, batchId: null, cancelled: false });
    }
  }
  // Compiler-added components (such as terrain) have batch slots but no named inventory item.
  const named = new Set(db.all<{ key: string }>("SELECT key FROM release_items WHERE project_id=:project", args).map(row => row.key));
  const components = new Map<string, Source>();
  for (const batch of batchesById.values()) {
    for (const entry of batch.logical.values()) {
      if (entry.ordinal >= 0 && !named.has(entry.slot.spec.key)) {
        components.set(entry.slot.id, { ...entry, batchId: batch.id, cancelled: batch.state === "cancelled" });
      }
    }
  }
  logical.push(...components.values());
  const awaitingPlanning = db.get(`SELECT 1 FROM release_groups g JOIN release_inventories i ON i.project_id=g.project_id
    LEFT JOIN workspace_batches b ON b.id=g.batch_id WHERE g.project_id=:project AND i.auto_run=1
    AND (g.error_code IS NULL OR g.next_attempt_at IS NOT NULL)
    AND (g.plan_id IS NULL OR g.replan_requested=1 OR b.state='draft') LIMIT 1`, args);
  const brief = db.get<{ shared_brief: string }>("SELECT shared_brief FROM release_inventories WHERE project_id=:project", args)?.shared_brief;
  const stoppedJobs = new Set(rows.filter(job => !job.batch_resume && ["failed", "cancelled", "needs_attention"].includes(job.state)).map(job => job.batchId));
  const recoveryBatches = batches.filter(batch => batch.state === "cancelled" ||
    (batch.state === "confirmed" && (batch.hasError || stoppedJobs.has(batch.id)))).map(batch => batch.id);
  const running = awaitingProduction || Boolean(awaitingPlanning) || rows.some(job => job.batch_resume > 0 || job.state === "queued" || job.state === "running");
  return { jobs, logical, running, brief: brief || null, recoveryBatches, execution: batchExecutionTiming(rows, running ? "running" : "succeeded") };
}

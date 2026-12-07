import { DomainFailure } from "../../errors";
import type { HandlerContext } from "../../jobs/context";
import { observe } from "../../observability";
import { iso } from "../../util";

export function acquireProductionSlot(ctx: HandlerContext, slot: string, keys: string[]) {
  return ctx.queue.fenced(ctx.attempt, () => {
    const db = ctx.db;
    db.run(`DELETE FROM generation_permits WHERE NOT EXISTS (
      SELECT 1 FROM job_attempts a JOIN jobs j ON j.current_attempt_id=a.id
      WHERE a.id=generation_permits.attempt_id AND j.state='running' AND a.finished_at IS NULL AND a.lease_expires_at>:now)`,
      { now: iso(ctx.clock.now()) });
    const active = db.get<{ n: number }>("SELECT count(*) n FROM generation_permits")!.n;
    const configured = db.get<{ concurrency: number }>("SELECT concurrency FROM generation_runtime WHERE id=1")?.concurrency ?? ctx.config.generationConcurrency;
    if (configured !== ctx.config.generationConcurrency || active >= configured) return false;
    const owner = { project: ctx.job.project_id, job: ctx.job.id, slot };
    let inheritedRecipe: string | null = null;
    for (const key of keys) {
      const row = db.get<{ live: number; remote_state: string; same: number; processed_json: string | null }>(`SELECT
        EXISTS(SELECT 1 FROM generation_permits g WHERE g.job_id=k.job_id AND g.part_key=k.part_key) live,
        p.remote_state,p.processed_json, (k.job_id=:job AND k.part_key=:slot) same FROM generation_keys k
        JOIN job_parts p ON p.job_id=k.job_id AND p.part_key=k.part_key
        WHERE k.project_id=:project AND k.digest=:key`, { ...owner, key });
      if (!row || row.same) continue;
      if (row.live) return false;
      if (row.remote_state === "completed" && row.processed_json && JSON.parse(row.processed_json).recipe) inheritedRecipe = row.processed_json;
      if (["sending", "uncertain"].includes(row.remote_state)) {
        throw new DomainFailure("coverage_incomplete", "The shared input has a possibly charged submission. Resolve its original run.", { slotId: slot });
      }
    }
    db.run("INSERT INTO generation_permits VALUES (:job,:slot,:attempt)", { job: owner.job, slot, attempt: ctx.attempt.id });
    for (const key of keys) db.run(`INSERT INTO generation_keys VALUES (:project,:key,:job,:slot)
      ON CONFLICT(project_id,digest) DO UPDATE SET job_id=excluded.job_id,part_key=excluded.part_key`, { ...owner, key });
    if (inheritedRecipe) db.run(`UPDATE job_parts SET processed_json=:recipe, remote_state='completed'
      WHERE job_id=:job AND part_key=:slot AND remote_state='not_sent' AND json_extract(processed_json,'$.recipe') IS NULL`,
      { job: owner.job, slot, recipe: inheritedRecipe });
    const batch = db.get<{ batch_id: string }>("SELECT batch_id FROM workspace_batch_jobs WHERE job_id=:job", { job: owner.job });
    if (batch) db.run(`UPDATE workspace_batches SET concurrency_peak=MAX(concurrency_peak,(SELECT COUNT(*) FROM generation_permits p
      JOIN workspace_batch_jobs j ON j.job_id=p.job_id WHERE j.batch_id=:batch)) WHERE id=:batch`, { batch: batch.batch_id });
    observe("slot.acquired", { slots: active + 1, batchId: batch?.batch_id }, { fields: { slotId: slot } });
    return true;
  });
}

export function releaseProductionSlot(ctx: HandlerContext, slot: string) {
  ctx.db.transaction(() => {
    const args = { job: ctx.job.id, slot, attempt: ctx.attempt.id };
    if (!ctx.db.run("DELETE FROM generation_permits WHERE job_id=:job AND part_key=:slot AND attempt_id=:attempt", args).changes) return;
    const owner = { job: args.job, slot };
    ctx.db.run(`DELETE FROM generation_keys WHERE job_id=:job AND part_key=:slot AND NOT EXISTS (
      SELECT 1 FROM job_parts WHERE job_id=:job AND part_key=:slot AND (remote_state IN ('sending','uncertain')
        OR (remote_state='completed' AND json_extract(processed_json,'$.recipe') IS NOT NULL)))`, owner);
    ctx.db.run(`UPDATE jobs SET next_run_at=:now WHERE production_wait=1 AND state='queued' AND next_run_at>:now
      AND EXISTS (SELECT 1 FROM job_parts p WHERE p.job_id=jobs.id AND p.execution_state IN ('ready','waiting'))`, { now: iso(ctx.clock.now()) });
    observe("slot.released", {}, { fields: { slotId: slot } });
    reportBatchProgress(ctx);
  });
}

export function reportBatchProgress(ctx: HandlerContext) {
  const batch = ctx.db.get<{ id: string; concurrency_peak: number; progress_json: string | null }>(
    `SELECT b.id,b.concurrency_peak,b.progress_json FROM workspace_batch_jobs x JOIN workspace_batches b ON b.id=x.batch_id
      WHERE x.job_id=:job`, { job: ctx.job.id });
  if (!batch) return;
  const counts = ctx.db.get<{ ready: number; waiting: number; failed: number; running: number }>(
    `SELECT COUNT(*) FILTER (WHERE j.state IN ('running','queued') AND p.execution_state='ready') ready,
        COUNT(*) FILTER (WHERE j.state IN ('running','queued') AND p.execution_state='waiting') waiting,
        COUNT(*) FILTER (WHERE p.execution_state IN ('failed','uncertain','blocked')) failed,
        COUNT(g.attempt_id) running
      FROM workspace_batch_jobs x JOIN jobs j ON j.id=x.job_id JOIN job_parts p ON p.job_id=j.id
      LEFT JOIN generation_permits g ON g.job_id=p.job_id AND g.part_key=p.part_key WHERE x.batch_id=:batch`, { batch: batch.id })!;
  const stats = { ...counts, peak: batch.concurrency_peak };
  const json = JSON.stringify(stats);
  if (batch.progress_json === json) return;
  ctx.db.run("UPDATE workspace_batches SET progress_json=:json WHERE id=:batch", { json, batch: batch.id });
  observe("batch.progress", { ...stats, batchId: batch.id });
}

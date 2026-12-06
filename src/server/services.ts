import { readJobExecution } from "./jobs/execution-time";
import { z } from "zod";
import { AssetFamily } from "@/contracts";
import { statfs } from "node:fs/promises";
import { migrationStatus } from "./db/migrate";
import { type JobRow, toJobView } from "./jobs/queue";
import type { Studio } from "./studio";

export function jobView(studio: Studio, job: JobRow) {
  return toJobView(job, studio.queue.parts(job.id), readJobExecution(studio.db, job.id));
}

export async function health(studio: Studio) {
  const now = Date.now();
  const workers = studio.db.all<{ worker_id: string; pid: number; last_seen_at: string; current_job_id: string | null }>(
    "SELECT worker_id, pid, last_seen_at, current_job_id FROM worker_heartbeats ORDER BY last_seen_at DESC",
  );
  const online = workers.filter((worker) => now - Date.parse(worker.last_seen_at) < 15_000);
  const fs = await statfs(studio.config.paths.dataDir);
  const migrations = migrationStatus(studio.db);
  return {
    ok: online.length > 0 && migrations.current === migrations.latest,
    sqlite: { version: studio.db.sqliteVersion(), schemaVersion: migrations.current, latest: migrations.latest },
    storage: { freeBytes: Number(fs.bavail) * Number(fs.bsize) },
    worker: { online: online.length > 0, workers: online.map(worker => ({ ...worker, current_job_ids: studio.db.all<{id:string}>(
      "SELECT j.id FROM jobs j JOIN job_attempts a ON a.id=j.current_attempt_id WHERE j.state='running' AND a.worker_id=:worker",
      { worker: worker.worker_id }).map(job => job.id) })), generationConcurrency: studio.config.generationConcurrency },
  };
}

export const CreateAssetInput = z.strictObject({
  family: AssetFamily,
  kind: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(120),
});

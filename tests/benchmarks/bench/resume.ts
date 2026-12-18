import { existsSync, lstatSync, openSync, readFileSync, writeFileSync, closeSync, unlinkSync } from "node:fs";
import path from "node:path";
import { ensure, sha, type Entry } from "./base";
import type { Bench } from "./live";

export function lockRun(dir: string) {
  const file = path.join(dir, "active.lock");
  if (existsSync(file)) {
    ensure(lstatSync(file).isFile(), "invalid_lock");
    const pid = Number(readFileSync(file, "utf8"));
    ensure(Number.isSafeInteger(pid) && pid > 0, "invalid_lock");
    try {
      process.kill(pid, 0);
      throw new Error("run_active");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    }
    ensure(Number(readFileSync(file, "utf8")) === pid, "lock_changed");
    unlinkSync(file);
  }
  const fd = openSync(file, "wx");
  try {
    writeFileSync(fd, String(process.pid));
  } finally {
    closeSync(fd);
  }
  return () => unlinkSync(file);
}

export function reconcile(ctx: Bench, e: Entry) {
  const jobs = ctx.studio.db.all<{ id: string }>(
    "SELECT id FROM jobs WHERE project_id=:p AND json_extract(request_json,'$.planId')=:plan AND json_extract(request_json,'$.digest')=:digest",
    { p: e.projectId, plan: e.planId, digest: e.digest },
  );
  ensure(jobs.length <= 1, "ambiguous_execution");
  if (e.jobId) ensure(jobs[0]?.id === e.jobId, "missing_execution");
  if (jobs.length && !e.jobId) {
    e.jobId = jobs[0]!.id;
    ctx.persist();
  }
  return e.jobId;
}
export async function enqueue(ctx: Bench, e: Entry) {
  if (reconcile(ctx, e)) return;
  const { projectId, planId, digest, slotIds } = e;
  const key = "qbench-" + sha(ctx.run.name + e.key + digest);
  try {
    const job = await ctx.post<{ jobId: string }>(
      "/api/v1/projects/" + projectId + "/generation/asset-runs",
      { planId, digest, slotIds, modelRuns: e.expectedCalls },
      key,
    );
    e.jobId = job.jobId;
    ctx.persist();
  } catch (error) {
    if (!reconcile(ctx, e)) throw error;
  }
}

import { enqueue, reconcile } from "./resume";
import { JobRunner } from "@/server/jobs/runner";
import { lookupAssetPlan } from "@/server/generation/planning/asset-harness";
import type { Bench } from "./live";
import { counterpart, ensure, sha, units, type Case, type Entry, type Run } from "./base";

export const approval = (run: Run, items: Case[]) =>
  sha(JSON.stringify(items.map((item) => counterpart(run, item.id))));
export function outstanding(run: Run, ids: Set<string>) {
  return units
    .filter((u) => ids.has(u.item.id))
    .map((u) => {
      const e = run.units[u.key];
      ensure(e && !e.blocked.length && !run.frozen[u.item.id]?.notes?.length, "unresolved_spec");
      return e;
    });
}
export async function produce(ctx: Bench, items: Case[], approve?: string) {
  const { run, studio, persist } = ctx;
  const ids = new Set(items.map((i) => i.id));
  const entries = outstanding(run, ids);
  const stamp = approval(run, items);
  if (!items.every((item) => run.approved[item.id] === counterpart(run, item.id))) {
    if (stamp !== approve) {
      console.log("Verify the saved intents and specs first. --approve " + stamp);
      throw new Error("review_pending");
    }
    for (const item of items) run.approved[item.id] = counterpart(run, item.id);
    persist();
  }
  for (const entry of entries) reconcile(ctx, entry);
  const needed = entries.filter((e) => !e.jobId).reduce((n, e) => n + e.expectedCalls, 0);
  ensure(needed + ctx.used() <= run.cap, "budget_exceeded");
  for (const entry of entries) {
    const { projectId, planId, digest } = entry;
    ensure(lookupAssetPlan(studio.db, projectId, planId).plan.digest === digest, "plan_changed");
  }
  const active = studio.db.all<{ id: string }>("SELECT id FROM jobs WHERE state IN ('queued','running')");
  ensure(
    active.every((job) => entries.some((entry) => entry.jobId === job.id)),
    "resume_original_set",
  );
  const read = (e: Entry) =>
    !e.jobId
      ? "waiting"
      : studio.db.get<{ state: string }>("SELECT state FROM jobs WHERE id=:j AND project_id=:p", {
          j: e.jobId!,
          p: e.projectId,
        })?.state;
  const pending = () => entries.some((e) => ["queued", "running"].includes(read(e) ?? ""));
  const waiting = entries.filter((e) => !e.jobId);
  const fill = async () => {
    const count = entries.filter((e) => ["queued", "running"].includes(read(e) ?? "")).length;
    const capacity = (studio.config.maxActiveJobs ?? entries.length) - count;
    for (let i = 0; i < capacity && waiting.length; i++) {
      const e = waiting.shift()!;
      await enqueue(ctx, e);
      console.log(e.key, "queued", e.jobId);
    }
  };
  const workers = Array.from(
    { length: Math.min(studio.config.generationConcurrency, entries.length) },
    (_, i) =>
      new JobRunner(studio, {
        workerId: "bench-" + process.pid + "-" + i,
        heartbeatMs: Math.floor(studio.queue.options.leaseMs / 3),
      }),
  );
  let previous = "";
  const progress = () => {
    const result = entries.map((e) => e.key + "=" + read(e)).join(" ");
    if (previous !== result) console.log("sessions", ctx.used(), result);
    previous = result;
  };
  const timer = setInterval(progress, 5000);
  try {
    do {
      await fill();
      const results = await Promise.allSettled(
        workers.map(async (worker) => {
          while (pending()) {
            if (!(await worker.runOnce())) await Bun.sleep(600);
          }
        }),
      );
      for (const result of results) if (result.status === "rejected") throw result.reason;
    } while (waiting.length);
  } finally {
    clearInterval(timer);
    progress();
  }
}

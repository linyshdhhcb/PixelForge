import { lookupAssetPlan } from "@/server/generation/planning/asset-harness";
import { getCachedOutput, slotCacheKey } from "@/server/generation/production-cache";
import { directory, ensure, load, save, sha, units } from "../quality-bench/base";
import { lockRun } from "../quality-bench/resume";
import { openBench } from "../quality-bench/live";
import { replay } from "../quality-bench/report";
import { candidateDirectory } from "./diagnostics";
import type { PlanIR } from "@/contracts/asset-plan";
import path from "node:path";

const dir = candidateDirectory(process.argv[2]!);
const unlock = lockRun(dir);
try {
  const ctx = await openBench(dir, 12, false);
  try {
    const { studio, run } = ctx;
    const count = () => studio.db.get<{ n: number }>("SELECT COUNT(*) n FROM asset_revisions")!.n;
    const initial = { used: ctx.used(), revisions: count() };
    const evidence = [];
    for (const row of replay(
      dir,
      units.filter((u) => u.item.playback === "still"),
    )) {
      const { key } = row.u;
      const entry = run.units[key]!;
      const { projectId, planId, slotIds, digest } = entry;
      const job = await ctx.post<{ jobId: string }>(
        "/api/v1/projects/" + projectId + "/generation/asset-runs",
        { planId, digest, slotIds, modelRuns: entry.expectedCalls },
        "qbench-" + sha(run.name + key + digest),
      );
      ensure(job.jobId === entry.jobId, "unexpected_job");
      const saved = JSON.parse(studio.queue.getForProject(projectId, job.jobId).request_json);
      const slot = lookupAssetPlan(studio.db, projectId, planId).plan.slots.find((s) => s.id === slotIds[0])!;
      const previous = load<{ plan: PlanIR }>(path.join(directory("base-v1"), key, "spec.json")).plan.slots.find(
        (s) => s.id === slotIds[0],
      )!;
      const a = slotCacheKey(slot, saved),
        b = slotCacheKey(previous, saved);
      ensure(a !== b && !getCachedOutput(studio.db, projectId, b), "old_cache_reused");
      if (row.result?.technical)
        ensure(
          getCachedOutput(studio.db, projectId, a)?.revisionId === row.result.revisions[0]!.revisionId,
          "different_revision",
        );
      evidence.push({ key, before: b, candidate: a, jobId: job.jobId });
    }
    const end = { used: ctx.used(), revisions: count() };
    ensure(initial.used === end.used && initial.revisions === end.revisions, "duplication");
    save(path.join(dir, "idempotency.json"), { initial, end, evidence });
    console.log(initial, end, evidence.length);
  } finally {
    await ctx.close();
  }
} finally {
  unlock();
}

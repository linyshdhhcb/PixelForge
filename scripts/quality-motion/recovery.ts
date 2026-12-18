import { JobRunner } from "@/server/jobs/runner";
import { existsSync } from "node:fs";
import path from "node:path";
import { readRun, requestPlanRun, createAssetPlan, lookupAssetPlan } from "@/server/generation/planning/asset-harness";
import { PlanBrief, type SlotOutput } from "@/contracts/asset-plan";
import { DomainFailure } from "@/server/errors";
import { openBench } from "../quality-bench/live";
import { lockRun } from "../quality-bench/resume";
import { ensure, load, save, sha, cases } from "../quality-bench/base";
import { motionDir } from "./audit";
import sharp from "sharp";
const name = process.argv[2]!;
ensure(name.startsWith("motion-") && process.env.PIXELFORGE_DIRECTED_MOTION === "1", "candidate_required");
const dir = motionDir(name),
  release = lockRun(dir);
try {
  const ctx = await openBench(dir, 20, false);
  try {
    const { studio, run } = ctx;
    const old = run.units["K1-auto"]!,
      project = old.projectId;
    const initial = readRun(studio, project, old.jobId!);
    ensure(initial.job.state === "succeeded", "initial_failed");
    const id = (stage: string) => initial.slots.find((s) => s.effectStage === stage)!.id;
    const outputs = (run: typeof initial) =>
      Object.fromEntries(run.slots.filter((s) => s.artifact).map((s) => [s.effectStage, s.artifact!])) as Record<
        string,
        SlotOutput
      >;
    const first = outputs(initial);
    const folder = path.join(dir, "recovery.json");
    type State = { planId: string; start: number; jobId?: string; fault?: boolean; retry?: number; proof?: unknown };
    let state: State;
    if (existsSync(folder)) state = load<State>(folder);
    else {
      ensure(ctx.used() === 19, "unexpected_usage");
      const source = run.frozen.K1!.intent!;
      const lead = source.assets[0]!;
      const brief = PlanBrief.parse({
        prompt: cases.find((c) => c.id === "K1")!.prompt,
        previousPlanId: old.planId,
        locale: "zh-CN",
        productionMode: "agent",
        budget: { maxModelRuns: 8, maxVariants: 16, maxOutputBytes: 8 * 1024 * 1024 },
      });
      const changed = await createAssetPlan(studio, project, brief, {
        ...source,
        assets: [{ ...lead, variants: [{ key: "impact", effectStage: "impact", label: "命中", color: "#d97bfe" }] }],
      });
      ensure(
        changed.changes?.affected.slice().sort().join() === [id("impact"), id("sequence")].sort().join(),
        "repair_scope",
      );
      state = { start: ctx.used(), planId: changed.planId };
      save(folder, state);
    }
    const plan = lookupAssetPlan(studio.db, project, state.planId).plan;
    if (!state.jobId) {
      const { job } = requestPlanRun(
        studio,
        project,
        { planId: state.planId, digest: plan.digest, slotIds: [id("sequence")], modelRuns: 1 },
        "motion-impact-" + sha(state.planId),
      );
      state.jobId = job.id;
      save(folder, state);
    }
    const read = () => readRun(studio, project, state.jobId!);
    if (read().job.state === "queued" && !state.fault) {
      const original = studio.blobs.read.bind(studio.blobs);
      studio.blobs.read = async function (hash) {
        // Fault at the actual dependency read after all inputs have been published.
        if (!state.fault && hash === first.charge!.metadataSha256 && new Error().stack?.includes("loadStage")) {
          state.fault = true;
          save(folder, state);
          throw new DomainFailure("validation_failed", "Isolated interruption at assembly.", {
            reason: "qa_interrupted_assembly",
          });
        }
        return original(hash);
      };
      try {
        await new JobRunner(studio, {
          heartbeatMs: Math.floor(studio.queue.options.leaseMs / 3),
          workerId: "assembly-" + process.pid + "-" + Date.now(),
        }).runOnce();
      } finally {
        studio.blobs.read = original;
      }
    }
    if (read().job.state === "failed" && state.fault && state.retry === undefined) {
      ensure(
        !outputs(read()).sequence && outputs(read()).impact?.revisionId !== first.impact!.revisionId,
        "unsafe_checkpoint",
      );
      state.retry = ctx.used();
      save(folder, state);
      studio.queue.retry(project, state.jobId);
    }
    if (read().job.state === "queued" && state.fault)
      await new JobRunner(studio, {
        heartbeatMs: Math.floor(studio.queue.options.leaseMs / 3),
        workerId: "assembly-" + process.pid + "-" + Date.now(),
      }).runOnce();
    const next = outputs(read());
    ensure(
      read().job.state === "succeeded" && state.fault && state.retry === ctx.used() && ctx.used() === state.start + 1,
      "recovery_incomplete",
    );
    const revisions = (r: typeof next) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.revisionId]));
    const sequence = async (r: typeof next) => {
      const v = r.sequence!;
      const data = JSON.parse(new TextDecoder().decode(await studio.blobs.read(v.metadataSha256!)));
      ensure(
        data.stages.length === 4 &&
          data.stages.every(
            (s: { stage: string; sourceRevisionId: string }) => r[s.stage]!.revisionId === s.sourceRevisionId,
          ),
        "dependency_changed",
      );
      const gif = await ctx.app.inject({
        url: "/api/v1/projects/" + project + "/media/" + v.fileId + "/download?format=gif",
      });
      ensure(
        gif.statusCode === 200 &&
          (await sharp(gif.rawPayload, { animated: true }).metadata()).pages === v.preview!.frames.length,
        "download_failed",
      );
      return {
        revisions: revisions(r),
        sha256: v.sha256,
        dependencyDigest: sha(JSON.stringify(data.performance.sources)),
        gif: sha(gif.rawPayload),
      };
    };
    const a = await sequence(first),
      b = await sequence(next);
    ensure(
      a.dependencyDigest !== b.dependencyDigest &&
        a.gif !== b.gif &&
        Object.keys(first)
          .filter((k) => a.revisions[k] !== b.revisions[k])
          .sort()
          .join() === "impact,sequence",
      "wrong_revisions",
    );
    state.proof = { before: a, after: b, calls: ctx.used() - state.start, recoveryCalls: ctx.used() - state.retry };
    save(folder, state);
    console.log(
      "restored",
      state.jobId,
      "new calls",
      ctx.used() - state.start,
      "repeat",
      ctx.used() - state.retry,
      sha(JSON.stringify(state.proof)),
    );
  } finally {
    await ctx.close();
  }
} finally {
  release();
}

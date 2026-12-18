import { Database } from "bun:sqlite";
import path from "node:path";
import { copyFileSync, cpSync, mkdirSync } from "node:fs";
import { loadConfig } from "@/server/config";
import { openStudio } from "@/server/studio";
import { JobRunner } from "@/server/jobs/runner";
import { createAssetPlan, lookupAssetPlan, requestPlanRun, readRun } from "@/server/generation/planning/asset-harness";
import { changeReference, ReferenceInput } from "@/server/project-workspace/style-references";
import { getRevision, getProject } from "@/server/catalog/catalog";
import { libraryMembership, visibleLibrary } from "@/server/catalog/library-membership";
import { ensure, load, save, type Run } from "../quality-bench/base";
import { PlanBrief } from "@/contracts/asset-plan";
import type { Media } from "../quality-bench/media";
const id = Bun.argv[2];
ensure(id && /^(warm|cool)-[1-9]\d?$/.test(id), "set");
const root = path.resolve("artifacts/qa/asset-quality/06", id);
const base = path.join(root, "local-data"),
  dir = path.join(root, "replay-" + Date.now());
const { projectId: p, planId, digest, slotIds } = load<Run>(path.join(root, "run.json")).units.set!;
const approved = load<Media[]>(path.join(root, "approved.json"));
const file = path.join(base, "studio.sqlite");
const old = new Database(file, { readonly: true });
mkdirSync(dir);
try {
  old.query("VACUUM INTO ?").run(path.join(dir, "studio.sqlite"));
} finally {
  old.close();
}
cpSync(path.join(base, "blobs"), path.join(dir, "blobs"), { recursive: true });
copyFileSync(path.join(base, ".runtime-settings-key"), path.join(dir, ".runtime-settings-key"));
const config = loadConfig({
  PIXELFORGE_DATA_DIR: dir,
  PIXELFORGE_LOG_DIR: path.join(dir, "logs"),
  PIXELFORGE_STARTER_DATA: "0",
});
process.env.PIXELFORGE_TRIAL_MAX_PLANNER_SESSIONS = "1";
process.env.PIXELFORGE_STYLE_EXTRACTION = "0";
const s = openStudio({ config });
const tally = () => s.db.get<{ units: number }>("SELECT units FROM trial_counters WHERE key='planner'")?.units;
try {
  const start = tally();
  const { plan } = lookupAssetPlan(s.db, p, planId);
  const project = getProject(s.db, p);
  ensure(plan.styleRevisionId === project.activeStyleRevisionId && plan.digest === digest, "wrong_style");
  // A new independent plan preserves existing approved assets. Check the exact
  // union, including superseded samples, without counting reference uploads.
  const previous = id.endsWith("-4")
    ? load<Media[]>(path.join(root, "..", id.replace(/-4$/, "-3"), "approved.json"))
    : [];
  const expectedCatalog = new Map([...previous, ...approved].map((item) => [item.assetId, item.revisionId]));
  const actual = s.db.all<{ id: string; rev: string }>(
    `WITH ${libraryMembership} SELECT id,library_revision_id AS rev FROM library_members`,
    { project: p, ...visibleLibrary },
  );
  ensure(
    actual.length === expectedCatalog.size && actual.every((a) => expectedCatalog.get(a.id) === a.rev),
    "library_membership",
  );
  for (const item of previous) {
    const prior = getRevision(s.db, p, item.revisionId);
    ensure(
      prior.assetId === item.assetId && (await s.blobs.verify(item.files[item.png]!.sha256)),
      "prior_revision_missing",
    );
  }
  const frozen = requestPlanRun(s, p, { planId, digest, slotIds, modelRuns: 0 }, "replay-frozen");
  const { style } = await changeReference(
    s,
    p,
    ReferenceInput.parse({
      expected: project.activeStyleRevisionId,
      source: { type: "rules" },
      instruction: "Clarify roughness with stepped shadows",
      lightFrom: "E",
    }),
  );
  ensure(style.id !== project.activeStyleRevisionId, "no_change");
  const runner = new JobRunner(s, { workerId: "pf-replay", heartbeatMs: Math.floor(s.queue.options.leaseMs / 3) });
  const verify = async (jobId: string, expected: Media[]) => {
    await runner.runOnce();
    const run = readRun(s, p, jobId);
    ensure(run.slots.length === expected.length && s.queue.getForProject(p, jobId).state === "succeeded", "run_failed");
    for (const row of expected) {
      const a = run.slots.find((q) => q.artifact?.revisionId === row.revisionId)?.artifact;
      ensure(a && a.sha256 === row.files[row.png]!.sha256 && (await s.blobs.verify(a.sha256)), "wrong_output");
      ensure(getRevision(s.db, p, row.revisionId).styleRevisionId === plan.styleRevisionId, "mutated_style");
    }
    ensure(start === tally(), "usage_changed");
  };
  await verify(frozen.job.id, approved);
  // Omit one in the isolated copy only, then force a deterministic replay of the saved recipe.
  const first = approved[0]!;
  const restore = requestPlanRun(s, p, { planId, digest, slotIds: slotIds.slice(0, 1), modelRuns: 0 }, "replay-repair");
  const sha = first.files[first.png]!.sha256;
  const local = s.blobs.pathFor(sha);
  ensure(path.resolve(local).startsWith(dir + path.sep), "unsafe_target");
  const missing = local + ".replay-skipped";
  const { renameSync } = await import("node:fs");
  renameSync(local, missing);
  await verify(restore.job.id, [first]);
  const next = await createAssetPlan(
    s,
    p,
    PlanBrief.parse({ prompt: "Replay intent", locale: "zh-CN", budget: plan.budget }),
    plan.intent,
  );
  ensure(
    next.plan.styleRevisionId === style.id &&
      next.plan.slots.every(
        (q) => q.spec.styleGuide?.lighting.lightFrom === "E" && !plan.slots.some((old) => old.digest === q.digest),
      ),
    "stale_style",
  );
  const events = s.db.all(
    "SELECT kind,COUNT(*) count FROM asset_plan_events WHERE job_id=:a OR job_id=:b GROUP BY kind",
    { a: frozen.job.id, b: restore.job.id },
  );
  const result = {
    id,
    slots: approved.length,
    catalog: actual.length,
    previous: previous.length,
    calls: tally()! - start!,
    restored: first.revisionId,
    sha,
    events,
    old: plan.styleRevisionId,
    new: style.id,
  };
  save(path.join(dir, "result.json"), result);
  console.log(path.basename(dir), result);
} finally {
  s.db.close();
}

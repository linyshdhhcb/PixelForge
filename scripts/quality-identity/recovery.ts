import { Database } from "bun:sqlite";
import path from "node:path";
import { mkdirSync, renameSync, copyFileSync, cpSync } from "node:fs";
import { loadConfig } from "@/server/config";
import { DomainFailure } from "@/server/errors";
import { openStudio } from "@/server/studio";
import { JobRunner } from "@/server/jobs/runner";
import { readRun, requestPlanRun } from "@/server/generation/planning/asset-harness";
import { ensure, load, save, type Run } from "../quality-bench/base";
import type { Media } from "../quality-bench/media";

type Sample = Media & {
  slot: string;
  action: string;
  direction: string;
  identity: string;
  parent?: string;
  costume?: string;
};
const root = path.resolve("artifacts/qa/asset-quality/07");
const readSet = (name: string) => load<Sample[]>(path.join(root, name, "approved.json"));
const clips = readSet("main-2");
const old = readSet("main-1");
const control = readSet("contrast-1");
ensure(
  clips.length === 13 &&
    old.every((m, i) =>
      clips[i]!.costume ? clips[i]!.revisionId !== m.revisionId : m.revisionId === clips[i]!.revisionId,
    ),
  "branch_drift",
);
ensure(
  control.every((m) => !clips.some((c) => m.identity === c.identity || m.assetId === c.assetId)),
  "shared_identity",
);
const base = path.join(root, "main-2"),
  dir = path.join(root, "recovery-" + Date.now());
mkdirSync(dir);
const source = path.join(base, "local-data");
const db = new Database(path.join(source, "studio.sqlite"), { readonly: true });
try {
  db.query("VACUUM INTO ?").run(path.join(dir, "studio.sqlite"));
} finally {
  db.close();
}
cpSync(path.join(source, "blobs"), path.join(dir, "blobs"), { recursive: true });
copyFileSync(path.join(source, ".runtime-settings-key"), path.join(dir, ".runtime-settings-key"));
process.env.PIXELFORGE_CHARACTER_IDENTITY = "0";
process.env.PIXELFORGE_TRIAL_MAX_PLANNER_SESSIONS = "1";
const config = loadConfig({
  PIXELFORGE_DATA_DIR: dir,
  PIXELFORGE_LOG_DIR: path.join(dir, "logs"),
  PIXELFORGE_STARTER_DATA: "0",
  PIXELFORGE_GENERATION_CONCURRENCY: "4",
});
const get = (id: string) => load<Run>(path.join(root, id, "run.json")).units.set!;
const { projectId, slotIds, digest, planId } = get("main-2");
let s = openStudio({ config });
const restart = () => {
  s.db.close();
  s = openStudio({ config });
};
const count = () => s.db.get<{ n: number }>("SELECT units n FROM trial_counters WHERE key='planner'")!.n;
const processOnce = async () => {
  const runner = new JobRunner(s, {
    workerId: "isolated-replay-" + Date.now(),
    heartbeatMs: Math.floor(s.queue.options.leaseMs / 3),
  });
  ensure(await runner.runOnce(), "no_job");
};
const enqueue = (key: string, slots = slotIds) =>
  requestPlanRun(s, projectId, { planId, digest, slotIds: slots, modelRuns: 0 }, key).job.id;
type Event = { seq: number; kind: string; slot_id: string; created_at: string };
const events = (id: string) =>
  s.db.all<Event>("SELECT seq,kind,slot_id,created_at FROM asset_plan_events WHERE job_id=:id ORDER BY seq", { id });
const check = (id: string, n = 13) => {
  const run = readRun(s, projectId, id);
  ensure(
    s.queue.getForProject(projectId, id).state === "succeeded" &&
      run.slots.length === n &&
      run.slots.every((slot) => slot.artifact?.revisionId === clips.find((c) => c.slot === slot.id)?.revisionId),
    "wrong_restore",
  );
};
try {
  const initial = count();
  const original = events(get("main-1").jobId!);
  const active = new Set<string>();
  let peak = 0;
  for (const e of original) {
    if (e.kind === "slot.started") active.add(e.slot_id);
    if (e.kind === "slot.published") active.delete(e.slot_id);
    peak = Math.max(peak, active.size);
  }
  console.log("live", peak, active.size, original.filter((e) => e.kind === "slot.started").length);
  ensure(
    peak === 4 &&
      active.size === 0 &&
      original.filter((e) => e.kind === "slot.started" && e.slot_id === clips[0]!.slot).length === 1,
    "bad_overlap",
  );
  for (const c of old.filter((m) => m.parent)) {
    const predecessor = old.find((m) => m.revisionId === c.parent)!;
    ensure(
      original.findIndex((e) => e.kind === "slot.published" && e.slot_id === predecessor.slot) <
        original.findIndex((e) => e.kind === "slot.started" && e.slot_id === c.slot),
      "early_start",
    );
  }
  const east = clips.find((m) => m.direction === "E" && m.action === "idle")!;
  const job = enqueue("fault-one-view");
  const verify = s.blobs.verify.bind(s.blobs);
  let injected = false;
  s.blobs.verify = async (key) => {
    if (!injected && key === east.files[east.png]!.sha256) {
      injected = true;
      throw new DomainFailure("validation_failed", "Injected direction fault");
    }
    return verify(key);
  };
  await processOnce();
  const before = s.queue.parts(job).map((p) => [p.part_key, p.execution_state]);
  console.log("fault", s.queue.get(job)?.state, before);
  ensure(
    injected &&
      s.queue.get(job)?.state === "failed" &&
      before.every(([id, state]) => {
        const c = clips.find((v) => v.slot === id)!;
        return c.direction !== "E" ? state === "published" : c === east ? state === "failed" : state === "blocked";
      }),
    "branch_isolation",
  );
  restart();
  s.queue.retry(projectId, job);
  await processOnce();
  check(job);
  ensure(
    clips.every((c) => events(job).filter((e) => e.kind === "slot.reused" && e.slot_id === c.slot).length === 1),
    "duplicate_replay",
  );
  const cancelled = enqueue("cancel-running");
  const next = s.blobs.verify.bind(s.blobs);
  let stop = false;
  s.blobs.verify = async (key) => {
    if (!stop && key === east.files[east.png]!.sha256) {
      stop = true;
      s.queue.requestCancel(projectId, cancelled);
    }
    return next(key);
  };
  await processOnce();
  ensure(stop && s.queue.get(cancelled)?.state === "cancelled", "not_cancelled");
  restart();
  s.queue.retry(projectId, cancelled, { resumeCancelled: true });
  await processOnce();
  check(cancelled);
  const leaf = clips.find((m) => m.action === "cast" && m.direction === "W")!;
  const sha = leaf.files[leaf.png]!.sha256;
  const local = s.blobs.pathFor(sha);
  ensure(path.resolve(local).startsWith(dir + path.sep), "wrong_cas");
  renameSync(local, local + ".offline");
  const repair = enqueue("one-only", [leaf.slot]);
  await processOnce();
  const detail = events(repair);
  console.log(
    "leaf",
    detail.map((e) => e.kind),
  );
  check(repair, 3);
  ensure(
    detail.filter((e) => e.kind === "slot.recipe_reused").length === 1 &&
      detail.some((e) => e.kind === "slot.recipe_reused" && e.slot_id === leaf.slot) &&
      (await s.blobs.verify(sha)),
    "repair_mismatch",
  );
  ensure(count() === initial, "unexpected_usage");
  save(path.join(dir, "result.json"), {
    peak,
    original,
    before,
    job: events(job),
    cancelled: events(cancelled),
    repair: detail,
    unchanged: 12,
    calls: count() - initial,
  });
  console.log(path.basename(dir), "ok");
} finally {
  s.db.close();
}

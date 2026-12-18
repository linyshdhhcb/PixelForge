import { expect, spyOn, test } from "bun:test";
import { saveSettings } from "../../runtime-settings";
import { rasterImage } from "../engines/pixelbolt/pixelbolt";
import { loadMigrations } from "../../db/migrate";
import { loadConfig } from "../../config";
import { DomainFailure } from "../../errors";
import { acquireProductionSlot, releaseProductionSlot } from "./production-permits";
import { makeCheckpoint, type HandlerContext } from "../../jobs/context";
import { openStudio } from "../../studio";
import { JobRunner } from "../../jobs/runner";
import { changeBatch, confirmBatch, createBatch, readBatch, upstreamOutput } from "./workspace-batches";
import { PlanBrief } from "@/contracts/asset-plan";
import { createProject } from "../../catalog/catalog";
import { makeTestStudio } from "../../testing";
import { createAssetPlan, readRun, requestPlanRun } from "../planning/asset-harness";
import { lockedEngine } from "../engines/registry";
import { drawingProgressReporter } from "../agent-replies";
import { workspaceSummary } from "../../project-workspace/workspace-summary";

const recipe = {
  drawing: {
    type: "art/1", ops: [
      { op: "rect", x: 8, y: 7, w: 14, h: 18, color: "#254360" },
      { op: "rect", x: 13, y: 5, w: 6, h: 7, color: "#d5a84d" },
      { op: "ellipse", x: 10, y: 10, w: 10, h: 11, color: "#91d6cf" },
    ]
  }, draftsReviewed: 1
};

test.each([1, 2, 4])("runs four independent props with concurrency %i", async limit => {
  const studio = makeTestStudio();
  studio.config.generationConcurrency = limit;
  const project = createProject(studio.db, studio.clock, { name: "Parallel QA" });
  const created = await createAssetPlan(studio, project.id, PlanBrief.parse({ prompt: "Four distinct relics", locale: "en" }),
    { summary: "Relics", assets: ["jade", "coral", "pearl", "shell"].map(key => ({ key, name: key, profile: "prop", description: "A small relic" })) });
  const slot = created.plan.slots[0]!;
  const engine = lockedEngine(slot.engine!, slot.spec)!;
  let active = 0;
  let peak = 0;
  const mock = spyOn(engine, "prepare").mockImplementation(async spec => {
    peak = Math.max(peak, ++active);
    const report = drawingProgressReporter();
    const reason = spec.key === "jade" ? "points" : "shapes";
    report?.({ kind: "slot.correcting", round: 1, reason });
    await Bun.sleep(80);
    report?.({ kind: "slot.corrected", round: 1, reason });
    active--;
    return recipe;
  });
  try {
    const { job } = requestPlanRun(studio, project.id, {
      planId: created.planId, digest: created.plan.digest,
      slotIds: created.plan.slots.map(item => item.id)
    }, "four-props");
    const start = performance.now();
    await studio.runner().runOnce();
    console.info("four props", { peak, elapsedMs: Math.round(performance.now() - start) });
    expect(studio.queue.get(job.id)?.state).toBe("succeeded");
    expect(peak).toBe(limit);
    const { events } = workspaceSummary(studio.db, project.id, { runId: job.id });
    const log = studio.telemetry.list({ jobId: job.id, limit: 100 }).entries;
    for (const slot of created.plan.slots) {
      const history = events.filter(e => e.slotId === slot.id && e.kind.startsWith("slot.correct")).reverse();
      expect(log.find(e => e.name === "slot.corrected" && e.slotId === slot.id)?.attributes)
        .toMatchObject({ attempt: 1, correction: slot.spec.key === "jade" ? "points" : "shapes" });
      expect(history.map(e => e.kind)).toEqual(["slot.correcting", "slot.corrected"]);
      for (const event of history) {
        expect(event.jobId).toBe(job.id);
        expect(event.details).toEqual({ round: 1, reason: slot.spec.key === "jade" ? "points" : "shapes" });
      }
    }
  } finally { mock.mockRestore(); studio.cleanup(); }
});

test("rejects invalid worker limits, detects incompatible live workers and permits the configured extremes", () => {
  for (const value of ["0", "-1", "1.5", "17", "", " 2", "NaN"]) {
    expect(() => loadConfig({ PIXELFORGE_GENERATION_CONCURRENCY: value })).toThrow();
  }
  expect(loadConfig({}).generationConcurrency).toBe(2);
  expect(loadConfig({ PIXELFORGE_GENERATION_CONCURRENCY: "16" }).generationConcurrency).toBe(16);
  const studio = makeTestStudio();
  try {
    studio.runner().registerHeartbeat(100);
    const other = new JobRunner({ ...studio, config: { ...studio.config, generationConcurrency: 1 } }, { workerId: "other", heartbeatMs: 5000 });
    expect(() => other.registerHeartbeat(101)).toThrow("Incompatible production worker");
    studio.clock.advance(31_000);
    other.registerHeartbeat(101);
  } finally { studio.cleanup(); }
});

test("publishing one slot unlocks its exact downstream on a second connection while a sibling remains inside the provider", async () => {
  const studio = makeTestStudio();
  const second = openStudio({ config: studio.config, clock: studio.clock });
  const project = createProject(studio.db, studio.clock, { name: "Two workers" });
  const { planId, plan } = await createAssetPlan(studio, project.id,
    PlanBrief.parse({ prompt: "Signal, stone and lantern", locale: "en", budget: { maxVariants: 2, maxModelRuns: 4 } }),
    { summary: "Cross-run inputs", assets: ["amber", "bronze", "crystal"].map(key => ({ key, name: key, description: key, profile: "prop", dependsOn: key === "crystal" ? ["amber"] : [] })) });
  const slots = plan.slots.map(s => s.id);
  const batch = createBatch(studio, project.id, { selections: [{ planId, digest: plan.digest, slotIds: slots }] }, false);
  const confirmed = confirmBatch(studio, project.id, batch.id, batch.digest, false);
  const firstId = confirmed.jobs[0]!.id;
  const opened = new Set<string>();
  const gates = new Map(["amber", "bronze", "crystal"].map(key => [key, Promise.withResolvers<void>()]));
  const engine = lockedEngine(plan.slots[0]!.engine!, plan.slots[0]!.spec)!;
  const prepare = spyOn(engine, "prepare").mockImplementation(async (spec, context) => {
    opened.add(spec.key);
    if (spec.key === "crystal") {
      expect(context.dependencies).toHaveLength(1);
      expect(studio.queue.get(firstId)?.state).toBe("running");
      expect(studio.db.get("SELECT status FROM asset_revisions WHERE id=:id", { id: context.dependencies[0]!.revisionId })).toEqual({ status: "approved" });
    }
    await gates.get(spec.key)!.promise;
    if (spec.key === "bronze") throw new DomainFailure("validation_failed", "Rejected shape");
    return recipe;
  });
  const secondRunner = new JobRunner(second, { workerId: "second", heartbeatMs: 5000 });
  const tasks: Promise<boolean>[] = [];
  try {
    tasks.push(studio.runner().runOnce());
    await until(() => opened.has("amber") && opened.has("bronze"));
    expect(await secondRunner.runOnce()).toBe(false);
    expect(opened.has("crystal")).toBe(false);
    expect(second.db.get("SELECT COUNT(*) n FROM generation_permits")).toEqual({ n: 2 });
    gates.get("amber")!.resolve();
    await until(() => Boolean(studio.queue.parts(firstId).find(p => p.execution_state === "published")));
    tasks.push(secondRunner.runOnce());
    await until(() => opened.has("crystal"));
    expect(second.db.get("SELECT COUNT(*) n FROM generation_permits")).toEqual({ n: 2 });
    gates.get("crystal")!.resolve();
    await tasks[1];
    gates.get("bronze")!.resolve();
    await tasks[0];
    const completed = readBatch(studio.db, project.id, batch.id);
    expect(completed.jobs.map(job => job.state)).toEqual(["failed", "succeeded"]);
    expect(completed.retryableJobIds).toEqual([firstId]);
    expect(() => changeBatch(studio, project.id, batch.id, "retry", false, false, [completed.jobs[1]!.id])).toThrow();
    expect(() => changeBatch(studio, project.id, batch.id, "retry", false, false, ["other-job"])).toThrow();
    const part = second.queue.parts(completed.jobs[1]!.id)[0]!;
    expect(JSON.parse(part.dependency_json!)[0].slotId).toBe(slots[0]);
    expect(second.db.get("SELECT COUNT(*) n FROM generation_permits")).toEqual({ n: 0 });
    const resumed = changeBatch(studio, project.id, batch.id, "retry", false, false, [firstId]);
    expect(resumed.jobs.map(job => job.state)).toEqual(["queued", "succeeded"]);
  } finally {
    for (const gate of gates.values()) gate.resolve();
    await Promise.allSettled(tasks); prepare.mockRestore(); second.db.close(); studio.cleanup();
  }
});

async function until(predicate: () => boolean) {
  const deadline = performance.now() + 3000;
  while (!predicate()) {
    if (performance.now() > deadline) throw Error("Timed out waiting for production checkpoint");
    await Bun.sleep(5);
  }
}

test("a definite rate limit defers without occupying capacity and resumes only after Retry-After", async () => {
  const studio = makeTestStudio();
  const project = createProject(studio.db, studio.clock, { name: "Limited provider" });
  const { planId, plan } = await createAssetPlan(studio, project.id, PlanBrief.parse({ prompt: "A jade pendant", locale: "en" }),
    { summary: "Rate limit", assets: [{ key: "pendant", name: "Jade", description: "A jade pendant", profile: "prop" }] });
  const slot = plan.slots[0]!;
  const prepare = spyOn(lockedEngine(slot.engine!, slot.spec)!, "prepare")
    .mockRejectedValueOnce(new DomainFailure("provider_rejected", "Too many requests", { providerStatus: 429, submissionRejected: true, retryAfterMs: 12345 }))
    .mockResolvedValue(recipe);
  try {
    const { job } = requestPlanRun(studio, project.id, { planId, digest: plan.digest, slotIds: [slot.id] }, "retry-429");
    await studio.runner().runOnce();
    expect(studio.queue.get(job.id)?.state).toBe("queued");
    expect(studio.queue.parts(job.id)[0]!.execution_state).toBe("backoff");
    expect(studio.db.get("SELECT COUNT(*) n FROM generation_permits")).toEqual({ n: 0 });
    studio.clock.advance(12344);
    expect(await studio.runner().runOnce()).toBe(false);
    studio.clock.advance(1);
    expect(await studio.runner().runOnce()).toBe(true);
    expect(studio.queue.get(job.id)?.state).toBe("succeeded");
    expect(studio.queue.parts(job.id)[0]!.submit_count).toBe(2);
  } finally { prepare.mockRestore(); studio.cleanup(); }
});

test("targeted recovery reserves only missing model calls and retains a published checkpoint", async () => {
  const studio = makeTestStudio();
  const project = createProject(studio.db, studio.clock, { name: "Resume with budget" });
  const { planId, plan } = await createAssetPlan(studio, project.id,
    PlanBrief.parse({ prompt: "A jade pendant and a bronze token", locale: "en", budget: { maxModelRuns: 2 } }),
    { summary: "Two relics", assets: ["pendant", "token"].map(key => ({ key, name: key, profile: "prop", description: key })) });
  const preview = createBatch(studio, project.id, { selections: [{ planId, digest: plan.digest, slotIds: plan.slots.map(s => s.id) }] }, false);
  const { jobs: [job] } = confirmBatch(studio, project.id, preview.id, preview.digest, false);
  const prepare = spyOn(lockedEngine(plan.slots[0]!.engine!, plan.slots[0]!.spec)!, "prepare").mockImplementation(async spec => {
    if (spec.key === "token") throw new DomainFailure("provider_balance", "Agent quota reached");
    return recipe;
  });
  try {
    await studio.runner().runOnce();
    const id = job!.id;
    const saved = studio.queue.parts(id).find(part => part.execution_state === "published")!;
    expect(saved.processed_json).toBeTruthy();
    expect(readBatch(studio.db, project.id, preview.id).retryBudgets).toEqual([
      { jobId: id, unfinished: 1, spent: 2, limit: 2, additional: 1 },
    ]);
    expect(() => changeBatch(studio, project.id, preview.id, "retry", false, false, [id])).toThrow("additional model calls");
    expect(studio.queue.get(id)?.state).toBe("failed");
    const original = studio.queue.get(id)?.request_json;
    changeBatch(studio, project.id, preview.id, "retry", false, false, [id], 1);
    expect(studio.queue.get(id)?.additional_model_runs).toBe(1);
    prepare.mockClear().mockResolvedValue(recipe);
    await studio.runner().runOnce();
    expect(prepare.mock.calls.map(([spec]) => spec.key)).toEqual(["token"]);
    expect(studio.queue.get(id)?.state).toBe("succeeded");
    expect(studio.queue.get(id)?.request_json).toBe(original);
    const parts = studio.queue.parts(id);
    expect(parts.find(part => part.part_key === saved.part_key)?.processed_json).toBe(saved.processed_json);
    expect(parts.reduce((spent, part) => spent + part.submit_count, 0)).toBe(3);
  } finally { prepare.mockRestore(); studio.cleanup(); }
});

test("zero-call retries recover a cached dependency chain after a transient verification failure", async () => {
  const studio = makeTestStudio();
  const project = createProject(studio.db, studio.clock, { name: "Frozen dependencies" });
  const { planId, plan } = await createAssetPlan(studio, project.id, PlanBrief.parse({ prompt: "Two props", locale: "en" }),
    { summary: "Test", assets: ["first", "second"].map(key => ({ key, name: key, profile: "prop", description: key,
      dependsOn: key === "first" ? [] : ["first"] })) });
  const selection = { planId, digest: plan.digest, slotIds: plan.slots.map(s => s.id) };
  const slot = plan.slots[0]!;
  const prepare = spyOn(lockedEngine(slot.engine!, slot.spec)!, "prepare").mockResolvedValue(recipe);
  const verify = studio.blobs.verify.bind(studio.blobs);
  try {
    const seed = requestPlanRun(studio, project.id, selection, "seed").job.id;
    await studio.runner().runOnce();
    expect(studio.queue.get(seed)?.state).toBe("succeeded");
    expect(prepare).toHaveBeenCalledTimes(2);
    const second = requestPlanRun(studio, project.id, { ...selection, modelRuns: 0 }, "replay").job.id;
    studio.blobs.verify = async () => { throw new DomainFailure("validation_failed", "Temporary read error"); };
    await studio.runner().runOnce();
    expect(studio.queue.get(second)?.state).toBe("failed");
    studio.blobs.verify = verify;
    studio.queue.retry(project.id, second);
    await studio.runner().runOnce();
    expect(studio.queue.get(second)?.state).toBe("succeeded");
    expect(studio.queue.get(second)?.additional_model_runs).toBe(0);
    expect(prepare).toHaveBeenCalledTimes(2);
    const ids = (id: string) => readRun(studio, project.id, id).slots.map(s => s.artifact?.revisionId);
    expect(ids(second)).toEqual(ids(seed));
  } finally {
    studio.blobs.verify = verify;
    prepare.mockRestore();
    studio.cleanup();
  }
});

test("two connections sharing an output only pay once, and simultaneous CAS writes keep the registered bytes", async () => {
  const studio = makeTestStudio();
  const other = openStudio({ config: studio.config, clock: studio.clock });
  const project = createProject(studio.db, studio.clock, { name: "Shared output" });
  const { planId, plan } = await createAssetPlan(studio, project.id, PlanBrief.parse({ prompt: "Shared lantern", locale: "en" }),
    { summary: "Lantern", assets: [{ key: "lantern", profile: "prop", name: "Lantern", description: "Patinated brass lantern" }] });
  const slot = plan.slots[0]!;
  const selection = { planId, digest: plan.digest, slotIds: [slot.id] };
  const original = requestPlanRun(studio, project.id, selection, "original");
  const duplicate = requestPlanRun(other, project.id, selection, "duplicate");
  const gate = Promise.withResolvers<void>();
  const prepare = spyOn(lockedEngine(slot.engine!, slot.spec)!, "prepare").mockImplementation(async () => { await gate.promise; return recipe; });
  const task = studio.runner().runOnce();
  const worker = new JobRunner(other, { workerId: "second", heartbeatMs: 5000 });
  try {
    await until(() => prepare.mock.calls.length === 1);
    await worker.runOnce();
    expect(other.queue.get(duplicate.job.id)?.state).toBe("queued");
    expect(other.queue.parts(duplicate.job.id)[0]!.submit_count).toBe(0);
    gate.resolve();
    await task;
    await worker.runOnce();
    const first = JSON.parse(studio.queue.get(original.job.id)!.result_json!);
    const second = JSON.parse(other.queue.get(duplicate.job.id)!.result_json!);
    expect(second.artifacts).toEqual(first.artifacts);
    expect(second.modelRuns).toBe(0);
    expect(prepare).toHaveBeenCalledTimes(1);
    const bytes = crypto.getRandomValues(new Uint8Array(4096));
    const blobs = await Promise.all([studio.blobs.putBytes(bytes), other.blobs.putBytes(bytes), studio.blobs.putBytes(bytes)]);
    expect(new Set(blobs.map(blob => blob.sha256)).size).toBe(1);
    expect(await other.blobs.verify(blobs[0]!.sha256)).toBe(true);
  } finally {
    gate.resolve();
    await task;
    prepare.mockRestore();
    other.db.close();
    studio.cleanup();
  }
});

test("cancelling a parallel run fences both in-flight outputs and requires explicit billing acknowledgement", async () => {
  const studio = makeTestStudio();
  const project = createProject(studio.db, studio.clock, { name: "Cancel production" });
  const { planId, plan } = await createAssetPlan(studio, project.id, PlanBrief.parse({ prompt: "Three tools", locale: "en" }),
    { summary: "Tools", assets: ["saw", "awl", "drill"].map(key => ({ key, name: key, profile: "prop", description: key })) });
  const first = plan.slots[0]!;
  const blocked = Promise.withResolvers<void>();
  const prepare = spyOn(lockedEngine(first.engine!, first.spec)!, "prepare").mockImplementation(async () => { await blocked.promise; throw new DomainFailure("provider_unavailable", "Provider did not return its submission status"); });
  const { job } = requestPlanRun(studio, project.id, { planId, digest: plan.digest, slotIds: plan.slots.map(slot => slot.id) }, "cancel");
  const task = studio.runner().runOnce();
  try {
    await until(() => prepare.mock.calls.length === 2);
    studio.queue.requestCancel(project.id, job.id);
    blocked.resolve();
    await task;
    expect(studio.queue.get(job.id)?.state).toBe("cancelled");
    expect(studio.queue.parts(job.id).map(p => p.submit_count)).toEqual([1, 1, 0]);
    expect(studio.db.get("SELECT COUNT(*) n FROM asset_plan_outputs")).toEqual({ n: 0 });
    expect(() => studio.queue.retry(project.id, job.id, { resumeCancelled: true })).toThrow();
    expect(studio.db.get("SELECT COUNT(*) n FROM generation_permits")).toEqual({ n: 0 });
  } finally {
    blocked.resolve();
    await task; prepare.mockRestore(); studio.cleanup();
  }
});

test("SQLite caps two connections globally and ignores release from an expired and reclaimed attempt", () => {
  const studio = makeTestStudio();
  const other = openStudio({ config: studio.config, clock: studio.clock });
  const project = createProject(studio.db, studio.clock, { name: "Shared permits" });
  for (const id of ["one", "two", "three"]) studio.queue.enqueue({ projectId: project.id, kind: "generation", request: { id }, idempotencyKey: id });
  function claim(connection: typeof other, worker: string): HandlerContext {
    const { job, attempt } = connection.queue.claim(worker)!;
    const signal = new AbortController().signal;
    connection.queue.ensureParts(attempt, [{ partKey: "part" }]);
    return { ...connection, job, attempt, signal, workDir: connection.config.paths.staging, checkpoint: makeCheckpoint(connection.queue, attempt, signal) };
  }
  try {
    const a = claim(studio, "a"), b = claim(other, "b"), c = claim(other, "b");
    expect(acquireProductionSlot(a, "part", ["a"])).toBe(true);
    expect(acquireProductionSlot(b, "part", ["b"])).toBe(true);
    expect(acquireProductionSlot(c, "part", ["c"])).toBe(false);
    studio.clock.advance(20_000);
    other.queue.heartbeat(b.attempt);
    other.queue.heartbeat(c.attempt);
    studio.clock.advance(11_000);
    const replacement = claim(other, "replacement");
    expect(replacement.job.id).toBe(a.job.id);
    expect(acquireProductionSlot(replacement, "part", ["a"])).toBe(true);
    releaseProductionSlot(a, "part");
    expect(acquireProductionSlot(c, "part", ["c"])).toBe(false);
    releaseProductionSlot(replacement, "part");
    expect(acquireProductionSlot(c, "part", ["c"])).toBe(true);
    expect(() => acquireProductionSlot(a, "part", ["late"])).toThrow();
  } finally { other.db.close(); studio.cleanup(); }
});

test("concurrent publication cannot spend the same remaining output bytes twice", async () => {
  const studio = makeTestStudio();
  const project = createProject(studio.db, studio.clock, { name: "Atomic bytes" });
  const { plan, planId } = await createAssetPlan(studio, project.id, PlanBrief.parse({ prompt: "Pair of copper relics", locale: "en" }),
    { summary: "Relics", assets: ["left", "right"].map(key => ({ key, name: key, profile: "prop", description: key })) });
  const slot = plan.slots[0]!, engine = lockedEngine(slot.engine!, slot.spec)!;
  const prepare = spyOn(engine, "prepare").mockResolvedValue(recipe);
  const real = engine.generate;
  const render = spyOn(engine, "generate").mockImplementation(async (...args) => {
    const image = await real(...args); return { ...image, metadata: { ...image.metadata, description: "x".repeat(2100) } };
  });
  try {
    const { job } = requestPlanRun(studio, project.id, { planId, digest: plan.digest, slotIds: plan.slots.map(s => s.id) }, "bytes");
    // The frozen estimate under-predicts output size. Either artifact fits; both cannot.
    studio.db.run("UPDATE jobs SET request_json=json_set(request_json,'$.outputBytes',4000) WHERE id=:id", { id: job.id });
    await studio.runner().runOnce();
    const parts = studio.queue.parts(job.id);
    expect(parts.filter(p => p.execution_state === "published")).toHaveLength(1);
    expect(parts.filter(p => p.execution_state === "failed").map(p => JSON.parse(p.error_json!).code)).toEqual(["budget_exceeded"]);
    expect(studio.db.get("SELECT COUNT(*) n FROM asset_revisions")).toEqual({ n: 1 });
    expect(parts.reduce((bytes, p) => bytes + (p.accounted_bytes ?? 0), 0)).toBeLessThanOrEqual(4000);
  } finally { render.mockRestore(); prepare.mockRestore(); studio.cleanup(); }
});

test("an uncertain shared submission cannot be paid for again by another job", async () => {
  const studio = makeTestStudio();
  const project = createProject(studio.db, studio.clock, { name: "Unknown submission" });
  const { planId, plan } = await createAssetPlan(studio, project.id, PlanBrief.parse({ prompt: "One shared seal", locale: "en" }),
    { summary: "Seal", assets: [{ key: "seal", name: "Seal", description: "Carved seal", profile: "prop" }] });
  const slot = plan.slots[0]!, selection = { planId, digest: plan.digest, slotIds: [slot.id] };
  const prepare = spyOn(lockedEngine(slot.engine!, slot.spec)!, "prepare").mockRejectedValue(new DomainFailure("provider_unavailable", "Timeout after sending"));
  try {
    const one = requestPlanRun(studio, project.id, selection, "one").job;
    const two = requestPlanRun(studio, project.id, selection, "two").job;
    await studio.runner().runOnce();
    await studio.runner().runOnce();
    expect(studio.queue.get(one.id)?.state).toBe("needs_attention");
    expect(studio.queue.parts(two.id)[0]).toMatchObject({ execution_state: "blocked", submit_count: 0 });
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(() => studio.queue.retry(project.id, one.id)).toThrow();
    studio.queue.retry(project.id, one.id, { acknowledgePossibleCharge: true });
    prepare.mockResolvedValue(recipe);
    await studio.runner().runOnce();
    studio.queue.retry(project.id, two.id);
    await studio.runner().runOnce();
    expect(studio.queue.get(two.id)?.state).toBe("succeeded");
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(studio.queue.parts(two.id)[0]!.submit_count).toBe(0);
  } finally { prepare.mockRestore(); studio.cleanup(); }
});

test("independent Worker processes reach the Image provider concurrently and publish their own approved revisions", async () => {
  const studio = makeTestStudio();
  const image = rasterImage(new Uint8Array([48, 80, 112, 255, 132, 196, 88, 255, 130, 49, 74, 255, 0, 0, 0, 0]), 2, 2);
  const gate = Promise.withResolvers<void>();
  const both = Promise.withResolvers<void>();
  let started = 0;
  const provider = Bun.serve({
    hostname: "127.0.0.1", port: 0, async fetch(request) {
      if (!new URL(request.url).pathname.endsWith("/images/generations")) return new Response(null, { status: 404 });
      if (++started === 2) both.resolve();
      await gate.promise;
      return Response.json({ data: [{ b64_json: Buffer.from(image.png).toString("base64") }] });
    }
  });
  const processes: ReturnType<typeof spawnWorker>[] = [];
  function spawnWorker(id: string) {
    const script = `import { openStudio } from "./src/server/studio"; import { JobRunner } from "./src/server/jobs/runner";
      const studio = openStudio(); const worker = new JobRunner(studio,{workerId:process.env.QA_WORKER_ID,heartbeatMs:1000});
      worker.registerHeartbeat(process.pid); try { await worker.runOnce(); } finally {studio.db.close();}`;
    return Bun.spawn([process.execPath, "-e", script], {
      env: {
        ...process.env, QA_WORKER_ID: id,
        PIXELFORGE_DATA_DIR: studio.config.paths.dataDir, PIXELFORGE_LOG_DIR: studio.config.logDirectory,
        PIXELFORGE_GENERATION_CONCURRENCY: "2"
      }, stdout: "ignore", stderr: "pipe"
    });
  }
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    saveSettings(studio, { revision: null, image: { provider: "fixture", baseUrl: provider.url.href + "v1", modelId: "barrier-image" } });
    const project = createProject(studio.db, studio.clock, { name: "Two processes" });
    const { planId, plan } = await createAssetPlan(studio, project.id, PlanBrief.parse({ prompt: "Two images", locale: "en", productionMode: "image" }),
      { summary: "Two images", assets: ["orb", "wand"].map(key => ({ key, name: key, description: key, profile: "prop" })) });
    const jobs = plan.slots.map(slot => requestPlanRun(studio, project.id, { planId, digest: plan.digest, slotIds: [slot.id] }, slot.id).job);
    processes.push(spawnWorker("process-a"), spawnWorker("process-b"));
    await Promise.race([both.promise, new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(Error("Workers did not reach the provider barrier")), 12_000); })]);
    const owners = studio.db.get<{ workers: number; permits: number }>(`SELECT COUNT(DISTINCT a.worker_id) workers,COUNT(*) permits
      FROM generation_permits g JOIN job_attempts a ON a.id=g.attempt_id`);
    expect(owners).toEqual({ workers: 2, permits: 2 });
    gate.resolve();
    expect(await Promise.all(processes.map(child => child.exited))).toEqual([0, 0]);
    expect(jobs.map(job => studio.queue.get(job.id)?.state)).toEqual(["succeeded", "succeeded"]);
  } finally {
    clearTimeout(timeout); gate.resolve();
    for (const child of processes) if (child.exitCode === null) child.kill();
    await Promise.allSettled(processes.map(child => child.exited));
    await provider.stop(true); studio.cleanup();
  }
}, 20_000);


test("upgrading preserves a stopped historical batch while leaving active or newly submitted work eligible", async () => {
  const studio = makeTestStudio();
  try {
    const project = createProject(studio.db, studio.clock, { name: "Upgrade" });
    const { planId, plan } = await createAssetPlan(studio, project.id, PlanBrief.parse({ prompt: "Two river stones", locale: "en" }),
      { summary: "Stones", assets: ["jade", "flint"].map(key => ({ key, name: key, profile: "prop", description: key })) });
    const batch = createBatch(studio, project.id, { selections: [{ planId, digest: plan.digest, slotIds: plan.slots.map(s => s.id) }] }, false);
    const confirmed = confirmBatch(studio, project.id, batch.id, batch.digest, false);
    const id = confirmed.jobs[0]!.id;
    const migration = loadMigrations().find(m => m.name === "preserve_stopped_batches")!;
    studio.db.run("UPDATE schema_migrations SET applied_at='2026-10-02' WHERE version=17");
    studio.db.run("UPDATE workspace_batches SET confirmed_at='2026-10-01', schedule_dirty=1 WHERE id=:id", { id: batch.id });
    const dirty = () => studio.db.get<{schedule_dirty: number}>("SELECT schedule_dirty FROM workspace_batches WHERE id=:id", { id: batch.id })!.schedule_dirty;
    studio.db.run("UPDATE jobs SET updated_at='2026-10-01' WHERE id=:id", { id });
    studio.db.exec(migration.sql);
    expect(dirty()).toBe(1);
    studio.db.run("UPDATE jobs SET state='needs_attention', updated_at='2026-10-01' WHERE id=:id", { id });
    studio.db.exec(migration.sql);
    expect(dirty()).toBe(0);
    studio.db.run("UPDATE workspace_batches SET confirmed_at='2026-10-03', schedule_dirty=1 WHERE id=:id", { id: batch.id });
    studio.db.exec(migration.sql);
    expect(dirty()).toBe(1);
  } finally { studio.cleanup(); }
});

test("cache repairs lost files with the locked recipe, even with zero new model calls", async () => {
  const studio = makeTestStudio();
  const project = createProject(studio.db, studio.clock, { name: "Repair cache" });
  const { planId, plan } = await createAssetPlan(studio, project.id, PlanBrief.parse({ prompt: "An astrolabe", locale: "en" }),
    { summary: "Instrument", assets: [{ key: "sphere", name: "Sphere", description: "Brass rings", profile: "prop" }] });
  const slot = plan.slots[0]!;
  const prepare = spyOn(lockedEngine(slot.engine!, slot.spec)!, "prepare").mockResolvedValue(recipe);
  const submit = (key: string, modelRuns: number) => requestPlanRun(studio, project.id,
    { planId, digest: plan.digest, slotIds: [slot.id], modelRuns }, key).job.id;
  try {
    const runner = studio.runner();
    const initial = submit("original", 1);
    await runner.runOnce();
    const approved = readRun(studio, project.id, initial).slots[0]!.artifact!;
    await studio.blobs.remove(approved.sha256);
    await studio.blobs.remove(approved.metadataSha256!);
    const rerun = submit("recover", 0);
    await runner.runOnce();
    const result = readRun(studio, project.id, rerun);
    expect(result.job.error).toBeNull();
    expect(result.job.state).toBe("succeeded");
    expect(result.slots[0]?.artifact).toEqual(approved);
    expect(result.events.some(event => event.kind === "slot.recipe_reused")).toBe(true);
    expect(await studio.blobs.verify(approved.sha256)).toBe(true);
    expect(await studio.blobs.verify(approved.metadataSha256!)).toBe(true);
    expect(prepare).toHaveBeenCalledTimes(1);
  } finally { prepare.mockRestore(); studio.cleanup(); }
});

test("a stale preview cannot be reused as an upstream input or win the final publish race on identical PNG bytes", async () => {
  const studio = makeTestStudio();
  const project = createProject(studio.db, studio.clock, { name: "Stale preview" });
  const { planId, plan } = await createAssetPlan(studio, project.id, PlanBrief.parse({ prompt: "A relic", locale: "en" }),
    { summary: "Relic", assets: [{ key: "relic", name: "Relic", description: "Brass rings", profile: "prop" }] });
  const slot = plan.slots[0]!;
  const prepare = spyOn(lockedEngine(slot.engine!, slot.spec)!, "prepare").mockResolvedValue(recipe);
  const submit = (key: string, modelRuns: number) => requestPlanRun(studio, project.id,
    { planId, digest: plan.digest, slotIds: [slot.id], modelRuns }, key).job.id;
  try {
    const runner = studio.runner();
    const initial = submit("original", 1);
    await runner.runOnce();
    const original = upstreamOutput(studio.db, project.id, initial, planId, slot);
    const stale = { ...original, preview: { kind: "animation", frames: [], playback: "once" } };
    studio.db.run("UPDATE job_parts SET processed_json=:part WHERE job_id=:job",
      { part: JSON.stringify({ output: stale }), job: initial });
    studio.db.run("UPDATE asset_plan_outputs SET output_json=:output WHERE revision_id=:revision",
      { output: JSON.stringify(stale), revision: original.revisionId });
    expect(() => upstreamOutput(studio.db, project.id, initial, planId, slot)).toThrow(DomainFailure);
    const repair = submit("repair", 0);
    await runner.runOnce();
    const restored = upstreamOutput(studio.db, project.id, repair, planId, slot);
    expect(restored.sha256).toBe(original.sha256);
    expect(restored.preview).toEqual(original.preview);
    expect(prepare).toHaveBeenCalledTimes(1);
  } finally { prepare.mockRestore(); studio.cleanup(); }
});

test("a missing checkpoint file blocks resume until restored without recharging the finished slot", async () => {
  const studio = makeTestStudio();
  const project = createProject(studio.db, studio.clock, { name: "Resume files" });
  const { planId, plan } = await createAssetPlan(studio, project.id, PlanBrief.parse({ prompt: "Relics", locale: "en" }),
    { summary: "Relics", assets: ["amber", "bronze"].map(key => ({ key, name: key, description: key, profile: "prop" })) });
  const slot = plan.slots[0]!;
  let first = true;
  const prepare = spyOn(lockedEngine(slot.engine!, slot.spec)!, "prepare").mockImplementation(async spec => {
    if (spec.key === "bronze" && first) { first = false; throw new DomainFailure("validation_failed", "Rejected drawing"); }
    return recipe;
  });
  try {
    const { job } = requestPlanRun(studio, project.id, { planId, digest: plan.digest, slotIds: plan.slots.map(s => s.id) }, "missing-checkpoint");
    const runner = studio.runner();
    await runner.runOnce();
    const output = readRun(studio, project.id, job.id).slots[0]!.artifact!;
    const metadata = await studio.blobs.read(output.metadataSha256!);
    await studio.blobs.remove(output.metadataSha256!);
    studio.queue.retry(project.id, job.id);
    await runner.runOnce();
    const stopped = readRun(studio, project.id, job.id);
    expect(stopped.job.state).toBe("failed");
    expect(stopped.slots[0]).toMatchObject({ artifact: null, executionState: "blocked", error: { code: "coverage_incomplete" } });
    expect(stopped.slots[1]?.artifact).toBeTruthy();
    await studio.blobs.putBytes(metadata);
    studio.queue.retry(project.id, job.id);
    await runner.runOnce();
    const restored = readRun(studio, project.id, job.id);
    expect(restored.job.state).toBe("succeeded");
    expect(restored.slots[0]?.artifact?.revisionId).toBe(output.revisionId);
    expect(prepare.mock.calls.filter(([spec]) => spec.key === "amber")).toHaveLength(1);
  } finally { prepare.mockRestore(); studio.cleanup(); }
});

test("a clip renderer returning one still cannot publish or unlock its dependents", async () => {
  const studio = makeTestStudio();
  const project = createProject(studio.db, studio.clock, { name: "Clip guard" });
  const { planId, plan } = await createAssetPlan(studio, project.id, PlanBrief.parse({ prompt: "Animated relic", locale: "en" }),
    { summary: "Animated relic", assets: [
      { key: "loop", name: "Tide", description: "Glowing ring", profile: "ui", animation: { playback: "loop" } },
      { key: "downstream", name: "Panel", description: "Tide panel", profile: "ui", dependsOn: ["loop"] },
    ] });
  const slot = plan.slots[0]!;
  const engine = lockedEngine(slot.engine!, slot.spec)!;
  const prepare = spyOn(engine, "prepare").mockResolvedValue(recipe);
  const png = new Uint8Array(32 * 32 * 4);
  png.set([128, 40, 40, 255, 45, 45, 230, 255]);
  const generate = spyOn(engine, "generate").mockReturnValue(rasterImage(png, 32, 32));
  try {
    const { job } = requestPlanRun(studio, project.id, { planId, digest: plan.digest, slotIds: plan.slots.map(s => s.id) }, "wrong-form");
    await studio.runner().runOnce();
    const run = readRun(studio, project.id, job.id);
    expect(run.job.state).toBe("failed");
    expect(run.slots[0]?.error).toMatchObject({ details: { reason: "missing_animation" } });
    expect(run.slots[1]?.executionState).toBe("blocked");
    expect(studio.db.get("SELECT count(*) n FROM asset_revisions")).toEqual({ n: 0 });
    expect(studio.db.get("SELECT count(*) n FROM asset_plan_outputs")).toEqual({ n: 0 });
  } finally { generate.mockRestore(); prepare.mockRestore(); studio.cleanup(); }
});

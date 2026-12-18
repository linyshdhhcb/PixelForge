import { expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import sharp from "sharp";
import * as engines from "../engines/registry";
import { renderAgentAnimation } from "../engines/animation/agent-animation";
import { rasterImage } from "../engines/pixelbolt/pixelbolt";
import { requestExport, getExport } from "../../export/exports";
import * as pi from "@/agent/pi-session";
import { animationRequirement, namedAnimationRequirement, scopedAnimationRequirement } from "@/agent/animation-requirements";
import { readAssetChecklist, readNumberedAssets } from "@/agent/project-inventory";
import { PlanBrief, type PlanIR } from "@/contracts/asset-plan";
import { buildApi } from "../../api";
import { createProject } from "../../catalog/catalog";
import { makeTestStudio } from "../../testing";
import { DomainFailure } from "../../errors";
import { createAssetPlan, readRun, requestPlanRun } from "./asset-harness";
import { confirmBatch, createBatch, readBatch, scheduleWorkspaceBatches } from "../execution/workspace-batches";
import { workspaceSummary } from "../../project-workspace/workspace-summary";

const loopDrawing = {
  pivot: { x: 32, y: 32 },
  parts: [{ name: "core", ops: [
    { op: "ellipse", x: 25, y: 21, w: 12, h: 12, color: "#8ed9ff" },
    { op: "ellipse", x: 28, y: 24, w: 4, h: 4, color: "#14141c" },
  ] }],
  frames: [0, 4, 0, -4].map(dx => ({ durationMs: 60, changes: [{ part: "core", dx }] })),
};

test("home submission survives disconnect, launches one checked batch and supports targeted follow-ups", async () => {
  const studio = makeTestStudio();
  const api = buildApi(studio);
  const headers = process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN ? { authorization: "Bearer " + process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN } : {};
  const model = { id: "ward", fingerprint: "8".repeat(64) };
  const active = spyOn(pi, "activePlannerModel").mockReturnValue(model);
  let plans = 0;
  const fixture = spyOn(pi, "runPlanner").mockImplementation(async input => {
    if (input.toolName === "submit_animation_geometry") {
      return { value: input.schema.parse(loopDrawing), model, draftsReviewed: 0 };
    }
    const ward = { key: "ward", name: "青羽护阵", profile: "effect", size: 64, production: "particle-effect",
      description: ++plans === 1 ? "Orbit feathers" : "Orbit golden feathers" };
    const assets = plans === 1 ? [ward, { ...ward, key: "mist", name: "雾环", description: "Orbit mist" }] : [ward];
    return { value: input.schema.parse({ summary: "Ward", assets }), model, draftsReviewed: 0 };
  });
  const brief = { locale: "zh-CN", prompt: "青羽护阵与雾环，分别无缝循环。" };
  const post = (url: string, payload: object, key = crypto.randomUUID()) => api.inject({
    method: "POST", url, payload: { ...payload, autoGenerate: true }, headers: { ...headers, "idempotency-key": key },
  });
  try {
    const key = crypto.randomUUID();
    const launch = (name = "Ward") => post("/api/v1/projects/launch", { name, brief }, key);
    const response = await launch();
    expect(response.statusCode).toBe(201);
    const { project, creationId } = response.json();
    expect((await launch()).json()).toEqual(response.json());
    expect((await launch("Other")).json().code).toBe("idempotency_conflict");
    const base = "/api/v1/projects/" + project.id;
    const status = async (id: string) => (await api.inject({ url: base + "/jobs/" + id, headers })).json().job;
    expect((await status(creationId)).state).toBe("queued");
    expect(workspaceSummary(studio.db, project.id, {}).creation).toEqual({ id: creationId, state: "queued" });
    expect(plans).toBe(0);
    const worker = studio.runner();
    await worker.runOnce();
    const job = await status(creationId);
    expect(job.error).toBeNull();
    expect(job.state).toBe("succeeded");
    expect(workspaceSummary(studio.db, project.id, {}).creation).toBeUndefined();
    const { planId, batchId } = job.result;
    expect(batchId).toBeTruthy();
    expect(workspaceSummary(studio.db, project.id, { batchId }).running).toBe(true);
    await worker.runOnce();
    const summary = workspaceSummary(studio.db, project.id, { batchId });
    expect(summary.totals.passed).toBe(2);
    expect(summary.runs).toHaveLength(1);
    const file = summary.variants[0]!.artifact!.fileId;
    const gif = await api.inject({ url: base + "/media/" + file + "/download?format=gif", headers });
    expect(await sharp(gif.rawPayload, { animated: true }).metadata()).toMatchObject({ pages: 4, loop: 0 });
    const edit = { ...brief, prompt: "给青羽加金边", previousPlanId: planId, targetKey: "ward" };
    const editKey = crypto.randomUUID();
    const submit = () => post(base + "/release/intake", edit, editKey);
    const revision = (await submit()).json();
    expect((await submit()).json()).toEqual(revision);
    await worker.runOnce();
    const revised = await status(revision.creationId);
    expect(revised.error).toBeNull();
    expect(revised.result.batchId).not.toBe(batchId);
    await worker.runOnce();
    const updated = workspaceSummary(studio.db, project.id, { batchId: revised.result.batchId });
    expect(updated.variants.map(item => item.slot.spec.key)).toEqual(["ward"]);
    expect(updated.latest?.plan.intent.assets.map(item => item.key)).toEqual(["ward", "mist"]);
    expect(updated.latest?.changes?.removed).toEqual([]);
    expect(updated.latest?.changes?.affected).toEqual(["ward:sustain"]);
    expect(updated.latest?.plan.projectScope).toMatchObject({ assetCount: 2, requiredVariants: 2 });
    expect(updated.totals.passed).toBe(1);
    expect(workspaceSummary(studio.db, project.id, { batchId }).totals.passed).toBe(2);
    expect(plans).toBe(2);
    expect((await launch()).json().creationId).toBe(creationId);
    expect(await worker.runOnce()).toBe(false);
  } finally { fixture.mockRestore(); active.mockRestore(); await api.close(); studio.cleanup(); }
});

test("automatic creation preserves an explicit unsupported size, surfaces failures and never silently retries", async () => {
  const studio = makeTestStudio();
  const api = buildApi(studio);
  const headers = process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN ? { authorization: "Bearer " + process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN } : {};
  const brief = { locale: "zh-CN", prompt: "16 px 的电锯" };
  const launch = (key: string) => api.inject({ method: "POST", url: "/api/v1/projects/launch",
    headers: { ...headers, "idempotency-key": key }, payload: { name: "Chainsaw", brief, pixelEnginePreference: "aseprite", autoGenerate: true } });
  let engineInstruction = "";
  const planner = spyOn(pi, "runPlanner").mockImplementation(async input => {
    engineInstruction = input.instruction;
    return { value: input.schema.parse({ summary: "A tool", assets: [
      { key: "saw", name: "电锯", profile: "prop", production: "equipment", size: 16, description: "Chainsaw" },
    ] }), model: { id: "fixture", fingerprint: "1".repeat(64) }, draftsReviewed: 0 };
  });
  try {
    const worker = studio.runner();
    expect((await launch("invalid")).statusCode).toBe(400);
    const { project, creationId } = (await launch(crypto.randomUUID())).json();
    await worker.runOnce();
    expect(engineInstruction).toContain("32 or 64 px");
    const blocked = studio.queue.getForProject(project.id, creationId);
    expect(blocked.state).toBe("succeeded");
    expect(JSON.parse(blocked.result_json!).batchId).toBeNull();
    const summary = workspaceSummary(studio.db, project.id, {});
    expect(summary.latest?.plan.slots[0]?.spec.size).toBe(16);
    expect(summary.batches).toHaveLength(0);
    planner.mockRejectedValueOnce(new DomainFailure("provider_auth", "Test failure"));
    const key = crypto.randomUUID();
    const second = (await launch(key)).json();
    await worker.runOnce();
    expect(workspaceSummary(studio.db, second.project.id, {}).creation?.state).toBe("failed");
    expect((await launch(key)).json().creationId).toBe(second.creationId);
    const cancelled = (await launch(crypto.randomUUID())).json();
    studio.queue.requestCancel(cancelled.project.id, cancelled.creationId);
    expect(await worker.runOnce()).toBe(false);
    expect(planner).toHaveBeenCalledTimes(2);
  } finally { planner.mockRestore(); await api.close(); studio.cleanup(); }
});

test("P02 rejects one-shot effects for a seamless loop even with a misleading animation field", async () => {
  const studio = makeTestStudio();
  const api = buildApi(studio);
  const model = { id: "ward", fingerprint: "8".repeat(64) };
  const active = spyOn(pi, "activePlannerModel").mockReturnValue(model);
  const fixture = spyOn(pi, "runPlanner").mockImplementation(async input => {
    if (input.toolName === "submit_animation_geometry") {
      return { value: input.schema.parse(loopDrawing), model, draftsReviewed: 0 };
    }
    expect(input.toolName).toBe("submit_asset_intent");
    const effect = { key: "ward", name: "青羽护阵", profile: "effect", size: 64, description: "Feathers orbit a glowing ward" };
    const proposal = (production: string, extra = {}) => ({ summary: "Ward", assets: [{ ...effect, production, ...extra }] });
    const wrong = input.schema.safeParse(proposal("hit-effect", { animation: { playback: "loop" } }));
    expect(wrong.success).toBe(false);
    if (!wrong.success) {
      expect(wrong.error.issues[0]?.path).toEqual(["assets", 0, "animation"]);
      expect(wrong.error.issues[0]?.message).toContain("loop");
    }
    expect(input.schema.safeParse(proposal("particle-effect", {
      variants: [{ key: "sustain", label: "Sustain", requirement: "optional" }],
    })).success).toBe(false);
    return { value: input.schema.parse(proposal("particle-effect")), model, draftsReviewed: 0 };
  });
  try {
    const project = createProject(studio.db, studio.clock, { name: "Looping ward" });
    const { plan, planId } = await createAssetPlan(studio, project.id, PlanBrief.parse({ locale: "zh-CN", prompt: "青羽护阵，羽毛环绕，无缝循环。" }));
    expect(plan.slots.filter(slot => slot.requirement === "required").map(slot => slot.spec.variant.effectStage)).toEqual(["sustain"]);
    expect(plan.slots.find(slot => slot.requirement === "required")?.blockedBy).toEqual([]);
    const event = studio.db.get<{ attributes_json: string }>("SELECT attributes_json FROM observability_events WHERE name='plan.animation_required'");
    expect(JSON.parse(event!.attributes_json)).toEqual({ affected: 1, reason: "animation_requirement_mismatch", outcome: "blocked" });
    const { job } = requestPlanRun(studio, project.id, { planId, digest: plan.digest, slotIds: ["ward:sustain"] }, "ward-playback");
    expect(await studio.runner().runOnce()).toBe(true);
    const run = readRun(studio, project.id, job.id);
    expect(run.job.state).toBe("succeeded");
    const artifact = run.slots.find(slot => slot.id === "ward:sustain")!.artifact!;
    expect(artifact.preview?.playback).toBe("loop");
    expect(artifact.preview?.frames).toHaveLength(4);
    const response = await api.inject({
      url: "/api/v1/projects/" + project.id + "/media/" + artifact.fileId + "/download?format=gif",
      headers: process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN ? { authorization: "Bearer " + process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN } : {},
    });
    expect(response.statusCode).toBe(200);
    expect(await sharp(response.rawPayload, { animated: true }).metadata()).toMatchObject({ pages: 4, loop: 0 });
  } finally { fixture.mockRestore(); active.mockRestore(); await api.close(); studio.cleanup(); }
});

test("P02 scopes an English loop instruction, a one-shot override and a still exception", async () => {
  const studio = makeTestStudio();
  const fixture = spyOn(pi, "runPlanner").mockImplementation(async input => {
    const proposal = (first: string, second: string) => ({ summary: "Mixed playback", assets: [
      { key: "item-1", name: "Lantern", profile: "prop", description: "Glowing", animation: { playback: first } },
      { key: "item-2", name: "Gate", profile: "prop", description: "Opens", animation: { playback: second } },
      { key: "item-3", name: "Badge", profile: "ui", production: "icon", description: "Shield badge" },
    ] });
    const reversed = input.schema.safeParse(proposal("once", "loop"));
    expect(reversed.success).toBe(false);
    if (!reversed.success) expect(reversed.error.issues.map(issue => issue.path)).toEqual([
      ["assets", 0, "animation"], ["assets", 1, "animation"],
    ]);
    return { value: input.schema.parse(proposal("loop", "once")), model: { id: "playback", fingerprint: "8".repeat(64) }, draftsReviewed: 0 };
  });
  try {
    const project = createProject(studio.db, studio.clock, { name: "Playback overrides" });
    const brief = PlanBrief.parse({ locale: "en", prompt: [
      "Every item must be a seamless loop.",
      "1. Lantern | Animated glow.",
      "2. Gate | Opening animation. Play once, no looping.",
      "3. Badge | Static only, no animation.",
    ].join("\n") });
    const { plan } = await createAssetPlan(studio, project.id, brief);
    expect(plan.slots.map(slot => slot.spec.animation?.playback ?? slot.spec.form)).toEqual(["loop", "once", "still"]);
  } finally { fixture.mockRestore(); studio.cleanup(); }
});

test("P02 distinguishes playback, negative instructions and materials without animation", () => {
  expect(animationRequirement("无缝纹理，静态图即可。")).toBeUndefined();
  expect(animationRequirement("No animation, just a seamless texture.")).toBeUndefined();
  expect(animationRequirement("不要循环动画，只给图标。")).toBeUndefined();
  expect(animationRequirement("Generate 10 seamless looping effects.", true)).toMatchObject({ playback: "loop" });
  expect(animationRequirement("单次播放开场，接着持续循环。")?.playback).toBeUndefined();
  expect(animationRequirement("待机循环和行走循环。挥剑单次播放。")?.playback).toBeUndefined();
  expect(namedAnimationRequirement("全部要求循环动画。徽章只要静态。", "徽章")).toBeUndefined();
  expect(animationRequirement("动画只播放一次，不要循环播放。")).toMatchObject({ playback: "once" });
  expect(animationRequirement("A seamlessly looping animation.")).toMatchObject({ playback: "loop" });
  expect(scopedAnimationRequirement("循环播放。", "每个都做动画，按「闭合 → 发光 → 闭合」顺序。"))
    .toMatchObject({ playback: "loop", beats: ["闭合", "发光", "闭合"] });
});

test("explicit animation rejects static proposals while preserving static items in the same inventory", async () => {
  const studio = makeTestStudio();
  const beats = ["closed", "opening", "open"];
  const fixture = spyOn(pi, "runPlanner").mockImplementation(async input => {
    const assets = [
      { key: "item-1", name: "Gate", profile: "prop", description: "Iron gate slowly opening", variants: [] },
      { key: "item-2", name: "Badge", profile: "ui", production: "icon", description: "Shield badge", variants: [] },
    ];
    const still = { summary: "Mixed inventory", assets };
    const rejected = input.schema.safeParse(still);
    expect(rejected.success).toBe(false);
    if (!rejected.success) expect(rejected.error.issues.map(issue => issue.path)).toEqual([["assets", 0, "animation"]]);
    const clip = (beats: string[]) => ({ ...still, assets: [
      { ...assets[0], animation: { playback: "once", beats } }, assets[1],
    ] });
    expect(input.schema.safeParse(clip(["closed", "open"])).success).toBe(false);
    return { value: input.schema.parse(clip(beats)), model: { id: "animation-fixture", fingerprint: "8".repeat(64) }, draftsReviewed: 0 };
  });
  try {
    const project = createProject(studio.db, studio.clock, { name: "Animated prop and still UI" });
    const brief = PlanBrief.parse({ locale: "en", prompt: [
      "Two deliverables:",
      '1. Gate | A playable animation with this timeline “closed → opening → open”.',
      "2. Badge | Static only, no animation.",
    ].join("\n") });
    const { plan } = await createAssetPlan(studio, project.id, brief);
    expect(plan.slots.map(slot => [slot.spec.key, slot.spec.form, slot.blockedBy])).toEqual([
      ["item-1", "clip", []], ["item-2", "still", []],
    ]);
    expect(plan.slots[0]!.spec.animation?.beats).toEqual(beats);
  } finally {
    fixture.mockRestore();
    studio.cleanup();
  }
});

test("one complete checklist plans every asset, normalizes map inputs and previews a split production batch", async () => {
  const studio = makeTestStudio();
  const app = buildApi(studio);
  const identity = { id: "project-inventory-fixture", fingerprint: "8".repeat(64) };
  const prompt = readFileSync(new URL("../../../../tests/fixtures/game-art-xuanling-valley-prompt.md", import.meta.url), "utf8");
  const scopedAssets = {
    "forge-flame": { profile: "effect", production: "particle-effect", size: 64 },
    "ward-loop": { profile: "effect", production: "particle-effect", size: 64 },
    "farm-terrain": { profile: "tile", production: "autotile", size: 16 },
    "farm-house": { profile: "environment", production: "building", size: 64 },
    "farm-tree": { profile: "environment", production: "tree", size: 32 },
    "farm-map": { profile: "map", production: "farm-map", size: 16, dependsOn: ["farm-house", "farm-terrain", "farm-tree"] },
  };
  const plannedKeys: string[] = [];
  const fixture = spyOn(pi, "runPlanner").mockImplementation(async input => {
    const context = input.context as { projectScope: { assigned: NonNullable<ReturnType<typeof readAssetChecklist>>["entries"] } };
    const assigned = context.projectScope.assigned;
    expect(assigned.length).toBeLessThanOrEqual(8);
    plannedKeys.push(...assigned.map(entry => entry.key));
    const assets = assigned.map(entry => ({
      key: entry.key, name: entry.key, description: entry.brief.slice(0, 300),
      ...(entry.key === "hero" ? { profile: "character", production: "npc", size: 64 } : scopedAssets[entry.key as keyof typeof scopedAssets] ??
        { profile: "prop", size: entry.key === "title-art" || entry.key === "ending-art" ? 320 : 32 }),
      variants: Array.from({ length: entry.variants! }, (_, index) => ({
        key: "v-" + (index + 1), label: "Variant " + (index + 1),
        ...(entry.key === "hero" && { direction: "S", action: "motion-" + index, playback: index < 8 ? "loop" : "once" }),
      })),
    }));
    if (assets.length > 1) expect(input.schema.safeParse({ summary: "Fixture", assets: assets.slice(1) }).success).toBe(false);
    return { value: input.schema.parse({ summary: "Fixture", assets }), model: identity, draftsReviewed: 0 };
  });
  try {
    const inventory = readAssetChecklist(prompt)!;
    expect(inventory.entries).toHaveLength(115);
    expect(inventory.entries.find(entry => entry.key === "hero")?.variants).toBe(16);
    const project = createProject(studio.db, studio.clock, { name: "Complete project fixture" });
    const headers = process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN
      ? { authorization: "Bearer " + process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN } : {};
    const base = "/api/v1/projects/" + project.id + "/generation";
    const response = await app.inject({ method: "POST", url: base + "/asset-plans", headers, payload: { locale: "zh-CN", prompt } });
    expect(response.statusCode).toBe(201);
    const { plan, draftBatchId } = response.json<{ plan: PlanIR; draftBatchId: string }>();
    expect(new Set(plannedKeys)).toEqual(new Set(inventory.entries.map(entry => entry.key)));
    expect(plannedKeys).toHaveLength(115);
    expect(plan.projectScope).toMatchObject({ assetCount: 115, requiredVariants: 207 });
    expect(plan.slots.filter(slot => slot.requirement === "required")).toHaveLength(207);
    for (const key of ["farm-tree", "farm-house"]) {
      expect(plan.slots.find(slot => slot.spec.key === key)).toMatchObject({ spec: { production: "map-object" }, blockedBy: [] });
    }
    expect(plan.slots.find(slot => slot.spec.key === "farm-map")).toMatchObject({
      blockedBy: [], dependencies: ["farm-house:v-1", "farm-terrain:v-1", "farm-tree:v-1"],
    });
    const draft = readBatch(studio.db, project.id, draftBatchId);
    expect(draft.state).toBe("draft");
    expect(draft.snapshot.logical).toHaveLength(207);
    expect(draft.snapshot.chunks.length).toBeGreaterThan(1);
    expect(draft.snapshot.chunks.flatMap(chunk => chunk.slotIds)).toHaveLength(205);
    expect(draft.snapshot.chunks.every(chunk => chunk.slotIds.length <= plan.budget.maxVariants &&
      chunk.modelRuns <= plan.budget.maxModelRuns)).toBe(true);
    expect(draft.snapshot.logical.filter(row => row.ordinal === -1).map(row => row.slot.spec.key).sort()).toEqual(["ending-art", "title-art"]);
    const workspace = (await app.inject({ url: base + "/workspace-summary", headers })).json();
    expect(workspace.draftBatchId).toBe(draftBatchId);

    // A controlled renderer makes all 205 publications reproducible without model credentials.
    const realLookup = engines.lockedEngine;
    const renderer = spyOn(engines, "lockedEngine").mockImplementation((choice, spec) => {
      const original = realLookup(choice,spec);
      if (!original) return;
      return { ...original, validateInputs: undefined, async prepare() { await Bun.sleep(3); return { fixture: true }; },
        generate(_recipe, spec) {
          if (spec.form === "clip") return renderAgentAnimation({ type: "agent-animation/1", drawing: loopDrawing }, spec);
          const pixels = new Uint8Array(spec.size * spec.size * 4);
          pixels.set([40, 100, 80, 255, 211, 172, 104, 255]);
          return rasterImage(pixels, spec.size, spec.size);
        } };
    });
    try {
      confirmBatch(studio, project.id, draftBatchId, draft.digest, false);
      const workers = [studio.runner(), studio.runner()];
      for (let round = 0; round < 150; round++) {
        const state = readBatch(studio.db, project.id, draftBatchId).state;
        if (state !== "running" && state !== "queued") break;
        const progress = await Promise.all(workers.map(worker => worker.runOnce()));
        if (progress.every(value => !value)) studio.clock.advance(2600);
      }
      const result = workspaceSummary(studio.db, project.id, {batchId:draftBatchId});
      expect(result.totals).toMatchObject({planned:207,generated:205,passed:205,failed:2});
      const hero = result.variants.filter(item => item.slot.spec.key === "hero");
      expect(hero).toHaveLength(16);
      for (const playback of ["once", "loop"]) {
        expect(hero.filter(item => item.artifact?.preview?.kind === "animation" &&
          item.artifact.preview.frames.length === 4 && item.artifact.preview.playback === playback &&
          item.slot.spec.variant.playback === playback)).toHaveLength(8);
      }
      for (const key of ["forge-flame", "ward-loop"]) {
        expect(result.variants.find(item => item.slot.spec.key === key)?.artifact?.preview?.playback).toBe("loop");
      }
      expect(result.batch!.state).toBe("blocked");
      expect(result.batch!.concurrencyPeak).toBe(2);
      expect(result.jobs.every(job => job.state === "succeeded")).toBe(true);
      const revisionIds = result.variants.flatMap(item => item.artifact ? [item.artifact.revisionId] : []);
      expect(new Set(revisionIds).size).toBe(205);
      const delivery = requestExport(studio, project.id, {profile:"portable-v1", revisionIds});
      await workers[0]!.runOnce();
      expect(getExport(studio.db, project.id, delivery.export.id).state).toBe("ready");
      const published = result.variants.find(item => item.artifact)!;
      studio.db.run("UPDATE assets SET archived_at=:at WHERE id=:id", { id: published.artifact!.assetId, at: studio.clock.now().toISOString() });
      const archived = workspaceSummary(studio.db, project.id, { batchId: draftBatchId }).variants.find(item => item.id === published.id);
      expect(archived).toMatchObject({ status: "blocked", artifact: null, error: { code: "coverage_incomplete" } });
      console.info("Whole-project production QA", { chunks:result.jobs.length, peak:result.batch!.concurrencyPeak, ...result.totals });
    } finally { renderer.mockRestore(); }
  } finally {
    fixture.mockRestore();
    await app.close();
    studio.cleanup();
  }
}, 30_000);

test("keeps the remaining project runnable when a model cannot plan one entry", async () => {
  const studio = makeTestStudio();
  const fixture = spyOn(pi, "runPlanner").mockImplementation(async input => {
    const { assigned } = (input.context as { projectScope: { assigned: { key: string }[] } }).projectScope;
    if (assigned.some(entry => entry.key === "bad")) {
      throw new DomainFailure("provider_rejected", "Malformed asset specification");
    }
    return { value: input.schema.parse({ summary: "Scoped plan", assets: [{
      key: "portrait", name: "Portrait", description: "Standalone portrait", profile: "character", production: "portrait", size: 64,
      variants: [{ key: "neutral", label: "Neutral" }, { key: "warning", label: "Warning" }],
    }] }), model: { id: "fixture", fingerprint: "8".repeat(64) }, draftsReviewed: 0 };
  });
  try {
    const { id } = createProject(studio.db, studio.clock, { name: "Planning recovery" });
    const prompt = "- `bad` Broken fixture. Target 3 variants.\n- `portrait` Dialogue portrait. Target 2 variants.";
    const { plan } = await createAssetPlan(studio, id, PlanBrief.parse({ prompt, locale: "en" }));
    expect(plan.projectScope).toMatchObject({ assetCount: 2, requiredVariants: 5 });
    expect(plan.slots.filter(slot => slot.spec.key === "bad").map(slot => slot.blockedBy)).toEqual(
      Array.from({ length: 3 }, () => ["planning_incomplete"]));
    expect(plan.slots.filter(slot => slot.spec.key === "portrait").map(slot => [slot.spec.form, slot.blockedBy])).toEqual(
      [["still", []], ["still", []]]);
  } finally {
    fixture.mockRestore();
    studio.cleanup();
  }
});

test("a failed chunk blocks its dependents while an independent chunk keeps running", async () => {
  const studio = makeTestStudio();
  const active = spyOn(pi, "activePlannerModel").mockReturnValue({ id: "fixture", fingerprint: "8".repeat(64) });
  try {
    const { id } = createProject(studio.db, studio.clock, { name: "Production recovery" });
    const { plan, planId } = await createAssetPlan(studio, id, PlanBrief.parse({
      prompt: "Independent batches", locale: "en", budget: { maxVariants: 1, maxModelRuns: 1 },
    }), { summary: "Fixture", assets: ["bad", "dependent", "independent"].map(key => ({
      key, name: key, description: key, profile: "prop", dependsOn: key === "dependent" ? ["bad"] : [],
    })) });
    const draft = createBatch(studio, id, { entireProject: true, selections: [{ planId, digest: plan.digest,
      slotIds: plan.slots.map(slot => slot.id) }] }, false);
    expect(draft.snapshot.chunks).toHaveLength(3);
    confirmBatch(studio, id, draft.id, draft.digest, false);
    const first = studio.queue.claim("fixture-worker")!;
    studio.queue.fail(first.attempt, new DomainFailure("validation_failed", "Fixture failure"), { retryable: false });
    scheduleWorkspaceBatches(studio);
    expect(readBatch(studio.db, id, draft.id).jobs.map(job => [job.ordinal, job.state])).toEqual([[0, "failed"], [2, "queued"]]);
    const statuses = workspaceSummary(studio.db, id, { batchId: draft.id }).variants.map(row => [row.slot.spec.key, row.status]);
    expect(statuses).toEqual([["bad", "failed"], ["dependent", "blocked"], ["independent", "queued"]]);
  } finally {
    active.mockRestore();
    studio.cleanup();
  }
});

test("a short numbered brief preserves all twenty named skills and creates a complete split batch", async () => {
  const studio = makeTestStudio();
  const app = buildApi(studio);
  const names = [
    "苍雷裂地", "赤焰回旋斩", "霜脊突刺", "墨潮吞没", "玄岩震荡", "藤狱绞缚", "青金修复阵", "日轮护盾",
    "幽魂穿刺", "虚空坍缩", "星陨轰击", "万剑归一", "风刃连切", "毒沼喷涌", "影步突袭", "电磁过载",
    "机械涡轮冲锋", "月蚀射线", "金砂时停", "凤凰涅槃",
  ];
  const prompt = "一次性生成以下 20 个独立技能动效。使用 128×128 透明画布。\n\n" + names.map((name, index) =>
    String(index + 1).padStart(2, "0") + ". " + name + "｜按这个技能设计命中和消散。").join("\n\n");
  const expectedKeys: string[] = [];
  const planner = spyOn(pi, "runPlanner").mockImplementation(async input => {
    expect(input.toolName).toBe("submit_asset_intent");
    const context = input.context as { prompt: string; projectScope: { assigned: { key: string; name: string; brief: string }[] } };
    expect(context.prompt).toBe("一次性生成以下 20 个独立技能动效。使用 128×128 透明画布。");
    expect(context.projectScope.assigned.length).toBeLessThanOrEqual(6);
    const assets = context.projectScope.assigned.map(entry => ({
      key: entry.key, name: "Model label", description: entry.brief, profile: "effect", production: "skill-effect", size: 128,
    }));
    expect(input.schema.safeParse({ summary: "Skills", assets: assets.slice(1) }).success).toBe(false);
    const excluded = { ...assets[0], variants: ["charge", "release", "impact", "dissipate"].map(stage => ({
      key: stage, effectStage: stage, label: stage, requirement: "excluded",
    })) };
    expect(input.schema.safeParse({ summary: "Skills", assets: [excluded, ...assets.slice(1)] }).success).toBe(false);
    expectedKeys.push(...assets.map(asset => asset.key));
    return { value: input.schema.parse({ summary: "Skills", assets }), model: { id: "fixture", fingerprint: "8".repeat(64) }, draftsReviewed: 0 };
  });
  try {
    const project = createProject(studio.db, studio.clock, { name: "Numbered skill list" });
    const previous = await createAssetPlan(studio, project.id, PlanBrief.parse({ prompt: "Old plan", locale: "zh-CN" }), {
      summary: "Old plan", assets: [{ key: "skybolt", name: names[0], profile: "effect",
        production: "hit-effect", size: 128, description: "Original" }],
    });
    const headers = process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN
      ? { authorization: "Bearer " + process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN } : {};
    const response = await app.inject({ method: "POST", url: "/api/v1/projects/" + project.id + "/generation/asset-plans", headers,
      payload: { locale: "zh-CN", prompt, previousPlanId: previous.planId } });
    expect(response.statusCode).toBe(201);
    const { plan, draftBatchId } = response.json<{ plan: PlanIR; draftBatchId: string }>();
    expect(plan.projectScope).toMatchObject({ assetCount: 20, requiredVariants: 100, planningGroups: 4 });
    expect(plan.intent.assets.map(asset => asset.name)).toEqual(names);
    expect(plan.intent.assets[0]!.key).toBe("skybolt");
    expect(new Set(expectedKeys).size).toBe(20);
    const batch = readBatch(studio.db, project.id, draftBatchId);
    expect(batch.snapshot.entireProject).toBe(true);
    expect(batch.snapshot.chunks.flatMap(chunk => chunk.slotIds)).toHaveLength(100);
    expect(batch.snapshot.logical.filter(row => row.slot.spec.variant.effectStage === "sequence")).toHaveLength(20);
    expect(studio.db.get("SELECT name FROM observability_events WHERE project_id=:p AND name='plan.inventory_selected'", { p: project.id }))
      .toEqual({ name: "plan.inventory_selected" });
    expect(() => readNumberedAssets(prompt.split("\n\n20.")[0]!)).toThrow(DomainFailure);
  } finally {
    planner.mockRestore();
    await app.close();
    studio.cleanup();
  }
});

test("explicit small asset counts reject omitted deliverables in direct planning", async () => {
  const studio = makeTestStudio();
  const assets = ["wand", "amulet", "coin"].map(key => ({ key, name: key, profile: "prop", description: key }));
  const planner = spyOn(pi, "runPlanner").mockImplementation(async input => {
    expect(input.toolName).toBe("submit_asset_intent");
    const context = input.context as { prompt: string };
    if (context.prompt === "Create 3 items for a merchant.") {
      expect(input.schema.safeParse({ summary: "Props", assets: assets.slice(1) }).success).toBe(false);
      expect(input.schema.safeParse({ summary: "Props", assets: [{ ...assets[0],
        variants: [{ key: "default", label: "Omitted", requirement: "excluded" }] }, ...assets.slice(1)] }).success).toBe(false);
    }
    return { value: input.schema.parse({ summary: "Props", assets }), model: { id: "fixture", fingerprint: "8".repeat(64) }, draftsReviewed: 0 };
  });
  try {
    const project = createProject(studio.db, studio.clock, { name: "Exact count" });
    const { plan, planId } = await createAssetPlan(studio, project.id, PlanBrief.parse({ locale: "en", prompt: "Create 3 items for a merchant." }));
    expect(plan.intent.assets).toHaveLength(3);
    for (const prompt of ["再生成 1 个道具。", "生成 1 个素材包。"]) {
      const updated = await createAssetPlan(studio, project.id, PlanBrief.parse({ locale: "zh-CN", prompt, previousPlanId: planId }));
      expect(updated.plan.intent.assets).toHaveLength(3);
    }
    const numbered = readNumberedAssets("以下２个道具\n０１、罗盘｜铜制\n   指针指北\n０２．灯笼：暖光");
    expect(numbered?.entries.map(item => [item.name, item.brief])).toEqual([["罗盘", "铜制\n指针指北"], ["灯笼", "暖光"]]);
    const checklist = readAssetChecklist("## 必交资产清单\n- `lantern` 铜灯\n- `coin` 古币。目标 1 个变体");
    expect(checklist?.entries.map(item => [item.key, item.variants])).toEqual([["lantern", undefined], ["coin", 1]]);
  } finally { planner.mockRestore(); studio.cleanup(); }
});

test("structured plans accept larger inventories and refuse a partial entire-project batch", async () => {
  const studio = makeTestStudio();
  const app = buildApi(studio);
  try {
    const project = createProject(studio.db, studio.clock, { name: "Structured scope" });
    const headers = process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN
      ? { authorization: "Bearer " + process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN } : {};
    const assets = Array.from({ length: 12 }, (_, index) => ({
      key: "prop-" + index, name: "Prop " + index, profile: "prop", description: "Relic",
    }));
    const base = "/api/v1/projects/" + project.id + "/generation";
    const response = await app.inject({ method: "POST", url: base + "/asset-plans", headers,
      payload: { prompt: "A structured inventory", locale: "en", intent: { summary: "Relics", assets } } });
    expect(response.statusCode).toBe(201);
    const created = response.json<{ planId: string; plan: PlanIR; draftBatchId: string }>();
    expect(created.plan.projectScope).toMatchObject({ assetCount: 12, requiredVariants: 12, planningGroups: 0 });
    const selections = [{ planId: created.planId, digest: created.plan.digest, slotIds: [created.plan.slots[0]!.id] }];
    const partial = await app.inject({ method: "POST", url: base + "/batches", headers, payload: { entireProject: true, selections } });
    expect(partial.json()).toMatchObject({ code: "coverage_incomplete", details: { missingCount: 11 } });
    const draft = createBatch(studio, project.id, { selections }, false);
    expect(draft.snapshot.logical).toHaveLength(1);
    studio.db.run("UPDATE workspace_batches SET snapshot_json=json_set(snapshot_json,'$.entireProject',json('true')) WHERE id=:id", { id: draft.id });
    expect(() => confirmBatch(studio, project.id, draft.id, draft.digest, false)).toThrow(DomainFailure);
    expect(readBatch(studio.db, project.id, draft.id).state).toBe("draft");
  } finally { await app.close(); studio.cleanup(); }
});

test("provider timeouts keep the named group visible without recursively resubmitting it", async () => {
  const studio = makeTestStudio();
  let calls = 0;
  const planner = spyOn(pi, "runPlanner").mockImplementation(async () => {
    calls++;
    throw new DomainFailure("provider_unavailable", "Transport timed out");
  });
  try {
    const project = createProject(studio.db, studio.clock, { name: "Timeout coverage" });
    const { plan } = await createAssetPlan(studio, project.id, PlanBrief.parse({
      locale: "zh-CN", prompt: "以下 3 个技能\n01. 苍雷｜落雷\n02. 冰斧｜挥斩\n03. 火雨｜落焰",
    }));
    expect(calls).toBe(1);
    expect(plan.intent.assets.map(asset => asset.name)).toEqual(["苍雷", "冰斧", "火雨"]);
    expect(plan.slots.map(slot => slot.blockedBy)).toEqual(Array.from({ length: 3 }, () => ["planning_incomplete"]));
  } finally { planner.mockRestore(); studio.cleanup(); }
});

test("three high-dimensional characters compile to a single complete plan and budgeted chunks", async () => {
  const studio = makeTestStudio();
  try {
    const project = createProject(studio.db, studio.clock, { name: "Full animation set" });
    const assets = ["alpha", "beta", "gamma"].map(key => ({
      key, name: key, description: "Eight-way scout", profile: "character", production: "npc",
      actions: ["idle", "run", "walk", "jump", "fly", "dash", "rest", "swim"],
      directions: ["N", "S", "E", "W", "NE", "SE", "NW", "SW"],
    }));
    const brief = PlanBrief.parse({ prompt: "Three scouts", locale: "en" });
    const { planId, plan } = await createAssetPlan(studio, project.id, brief, { summary: "Scouts", assets });
    expect(plan.projectScope).toEqual({ assetCount: 3, requiredVariants: 192, planningGroups: 0 });
    const ids = plan.slots.map(slot => slot.id);
    const batch = createBatch(studio, project.id, { entireProject: true, selections: [{ planId, digest: plan.digest, slotIds: ids }] }, false);
    expect(batch.snapshot.chunks.flatMap(chunk => chunk.slotIds)).toEqual(ids);
    expect(batch.snapshot.chunks.every(chunk => chunk.slotIds.length <= brief.budget.maxVariants &&
      chunk.modelRuns <= brief.budget.maxModelRuns && chunk.outputBytes <= brief.budget.maxOutputBytes)).toBe(true);
    const tooMany = Array.from({ length: 7 }, (_, i) => ({ ...assets[0], key: "scout-" + i }));
    await expect(createAssetPlan(studio, project.id, brief, { summary: "Beyond budget", assets: tooMany }))
      .rejects.toMatchObject({ code: "budget_exceeded" });
  } finally { studio.cleanup(); }
});

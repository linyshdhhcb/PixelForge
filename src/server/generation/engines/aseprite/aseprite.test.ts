import { expect, spyOn, test } from "bun:test";
import { readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import * as pi from "@/agent/pi-session";
import { createImage, encodePng, fillRect } from "@/lib/media/png";
import { readAsepriteHeader } from "@/lib/media/aseprite";
import { PlanBrief, type AssetSpec } from "@/contracts/asset-plan";
import { buildApi } from "../../../api";
import { createAsset, createProject, getRevision, publishRevision, reviewRevision } from "../../../catalog/catalog";
import { executionById, freezeExecution, saveSettings } from "../../../runtime-settings";
import { makeTestStudio } from "../../../testing";
import { createAssetPlan, readRun, requestPlanRun } from "../../planning/asset-harness";
import { enqueueCreation } from "../../planning/creation-job";
import { workspaceSummary } from "../../../project-workspace/workspace-summary";
import { lockedEngine, routeEngine } from "../registry";
import { asepriteEngine, asepriteLegacyEngine } from "./aseprite-engine";
import { compileAsepriteGeometry, periodicPoses } from "./geometry-compile";
import { geometryDraftSchema, resolveGeometryDraft, type GeometryDrawing } from "./geometry-recipe";
import { draftSchema, expandGridRows, type AsepriteDrawing } from "./recipe";
import { renderAseprite } from "./render";
import { asepriteExecutable, checkAseprite } from "./runtime";
import { applyVisualPatch, selectVisualPatch, type VisualReview } from "./visual-patch";

const spec: AssetSpec = {
  key: "lantern", name: "Signal lantern", description: "A two-tone signal lantern.", profile: "prop", form: "still", size: 32,
  palette: { policy: "strict", colors: ["#643b28", "#fef5c0"] }, variant: { key: "default", label: "Default" },
};
const drawing: AsepriteDrawing = {
  colors: ["#643b28", "#fef5c0"], pivot: [14, 23],
  layers: [
    { name: "body", grid: { x: 11, y: 15, rows: [".AAA.", "AAAAA", "AAAAA", ".AAA."] } },
    { name: "lamp", grid: { x: 13, y: 16, rows: ["BB", "BB"] } },
  ],
  frames: [{ durationMs: 100, changes: [] }],
};

test("explicit routing never substitutes Pixelbolt for an unavailable Aseprite choice", () => {
  expect(routeEngine(spec)?.id).toBe("pixelbolt");
  expect(routeEngine(spec, "pixelbolt", true)?.id).toBe("pixelbolt");
  expect(routeEngine(spec, "aseprite")).toBeNull();
  expect(routeEngine(spec, "aseprite", true)?.id).toBe("aseprite");
  expect(routeEngine({ ...spec, size: 16 }, "aseprite", true)).toBeNull();
  expect(routeEngine({ ...spec, profile: "tile", form: "tile", size: 16, production: "autotile" }, "aseprite", true)?.id).toBe("pixelbolt");
});

test("static environment sprites use native geometry while dedicated and unsupported forms stay separate", () => {
  for (const production of [undefined, "building", "tree", "crop", "interior", "furniture", "decal"] as const) {
    for (const size of [32, 64]) {
      const sprite: AssetSpec = { ...spec, profile: "environment", production, size };
      expect(asepriteEngine.capabilities().some(entry => entry.profile === sprite.profile &&
        entry.form === sprite.form && entry.production === production && entry.sizes.includes(size))).toBe(true);
      expect(asepriteLegacyEngine.supports(sprite)).toBe(false);
      const choice = routeEngine(sprite, "aseprite", true)!;
      expect(lockedEngine(choice, sprite)).toBe(asepriteEngine);
      expect(routeEngine(sprite, "aseprite", false)).toBeNull();
      expect(routeEngine({ ...sprite, size: 16 }, "aseprite", true)).toBeNull();
      expect(routeEngine({ ...sprite, form: "clip" }, "aseprite", true)).toBeNull();
      expect(routeEngine(sprite, "pixelbolt", true)?.id).toBe("pixelbolt");
    }
  }
  expect(routeEngine({ ...spec, profile: "environment", production: "map-object" }, "aseprite", true)?.id).toBe("pixelbolt");
});

test("project switch protects an earlier execution and the launch idempotency key", async () => {
  const studio = makeTestStudio();
  const api = buildApi(studio);
  try {
    const create = await api.inject({ method: "POST", url: "/api/v1/projects", payload: { name: "Old workflow" } });
    const { project } = create.json<{ project: { id: string; activeStyleRevisionId: string; pixelEnginePreference: string } }>();
    expect(project.pixelEnginePreference).toBe("auto");
    const frozen = freezeExecution(studio);
    const endpoint = `/api/v1/projects/${project.id}/pixel-engine`;
    const change = await api.inject({ method: "PATCH", url: endpoint, payload: { preference: "pixelbolt", expectedPreference: "auto" } });
    expect(change.statusCode).toBe(200);
    expect(change.json()).toMatchObject({ project: { pixelEnginePreference: "pixelbolt" } });
    expect((await api.inject({ method: "PATCH", url: endpoint, payload: { preference: "aseprite", expectedPreference: "auto" } })).statusCode).toBe(409);
    expect(executionById(studio, frozen.id).pixelEnginePreference).toBeUndefined();
    const plan = await createAssetPlan(studio, project.id, PlanBrief.parse({ prompt: spec.description, locale: "en" }), {
      summary: spec.description, assets: [{ key: spec.key, name: spec.name, description: spec.description, size: 32, profile: "prop" }],
    }, false, undefined, {
      executionId: frozen.id, styleRevisionId: project.activeStyleRevisionId, inventory: { shared: "", entries: [] }, attach() {},
    });
    expect(plan.plan.slots[0]?.engine?.id).toBe("pixelbolt");

    const request = { method: "POST" as const, url: "/api/v1/projects/launch",
      headers: { "idempotency-key": crypto.randomUUID() },
      payload: { name: "Native set", pixelEnginePreference: "pixelbolt",
        brief: { locale: "zh-CN", prompt: "生成以下2个素材\n1. 铜风铃｜32 像素铜铃\n2. 旧钱币｜32 像素钱币" } } };
    const release = await api.inject(request);
    expect(release.statusCode).toBe(201);
    expect(release.json().autoProduction).toBe(true);
    const releaseId = release.json().project.id as string;
    const snapshot = studio.db.get<{ execution_id: string }>("SELECT execution_id FROM release_inventories WHERE project_id=:id", { id: releaseId });
    const later = await api.inject({ method: "PATCH", url: `/api/v1/projects/${releaseId}/pixel-engine`,
      payload: { preference: "aseprite", expectedPreference: "pixelbolt" } });
    expect(later.statusCode).toBe(200);
    expect(executionById(studio, snapshot!.execution_id).pixelEnginePreference).toBe("pixelbolt");
    expect((await api.inject({ ...request, payload: { ...request.payload, pixelEnginePreference: "aseprite" } })).statusCode).toBe(409);
  } finally {
    await api.close();
    studio.cleanup();
  }
});

test("Aseprite authoring validates local replacements, frame count, palette and canvas bounds", () => {
  const validator = draftSchema(spec, () => drawing);
  expect(validator.safeParse({ drawing }).success).toBe(true);
  expect(validator.safeParse({ layerEdits: [{ layer: 1, grid: { x: 12, y: 17, rows: ["BBB"] } }] }).success).toBe(true);
  expect(validator.safeParse({ layerEdits: [{ layer: 1, grid: { x: 31, y: 17, rows: ["BB"] } }] }).success).toBe(false);
  expect(validator.safeParse({ drawing: { ...drawing, colors: ["#123456", "#fef5c0"] } }).success).toBe(false);
  expect(draftSchema({ ...spec, form: "clip", frameCount: 2 }).safeParse({ drawing }).success).toBe(false);
  expect(expandGridRows(["2a3.B", "B"], 6)).toEqual(["AA...B", "B....."]);
  expect(expandGridRows(["28A2.B"], 30)).toBeNull();
  expect(expandGridRows(["3Z"], 30)).toBeNull();
});

const hingedSpec = { ...spec, form: "clip", frameCount: 8,
  animation: { playback: "once", beats: ["open", "light", "close"] } } satisfies AssetSpec;
const hingedDrawing: GeometryDrawing = {
  pivot: { x: 15, y: 23 },
  materials: [{ name: "bronze", base: "#643b28", light: "#fef5c0" }],
  parts: [
    { name: "case", material: "bronze", role: "body",
      shapes: [{ op: "rect", x: 12, y: 15, w: 7, h: 8, tone: "base" }] },
    { name: "lid", material: "bronze", role: "detail", pivot: { x: 12, y: 14 },
      shapes: [{ op: "rect", x: 12, y: 12, w: 7, h: 3, tone: "light" }] },
  ],
  motion: { driver: "lid", durationMs: 720, beatTimes: [180, 270, 480], poses: [
    { atMs: 0, changes: [] },
    { atMs: 180, changes: [{ part: "lid", angle: -40 }] },
    { atMs: 270, changes: [{ part: "lid", angle: -65 }] },
    { atMs: 480, ease: "hold", changes: [] },
  ] },
};

test("periodic rotation closes in the authored direction for every layer without changing the saved recipe", () => {
  const motion = { driver: "lid", durationMs: 800, poses: [0, 1, 2, 3].map(i => ({
    atMs: i * 200, changes: [...(i ? [{ part: "lid", angle: i * 90 }] : []), { part: "case", angle: 30 - i * 90 }],
  })) };
  const original = structuredClone(motion);
  const { closing, poses, adjusted } = periodicPoses(motion);
  expect(adjusted).toBe(true);
  expect(poses).toEqual(original.poses);
  expect(closing).toEqual({ atMs: 800, changes: [{ part: "case", angle: -330 }, { part: "lid", angle: 360 }] });
  expect(motion).toEqual(original);
  const rotating = { ...hingedDrawing, pivot: { x: 15, y: 16 }, motion };
  const loop = { ...hingedSpec, animation: { playback: "loop" as const } };
  const compiled = compileAsepriteGeometry(rotating, loop);
  expect(compiled.frames).toHaveLength(8);
  expect(compiled.frames.map(f => f.durationMs)).toEqual(Array(8).fill(100));
  expect(compiled.frames.at(-1)).not.toEqual(compileAsepriteGeometry(rotating, loop, false).frames.at(-1));
  expect(compileAsepriteGeometry(hingedDrawing, hingedSpec)).toEqual(compileAsepriteGeometry(hingedDrawing, hingedSpec, false));
});

test("compressed closing intervals recover the usual cadence while respecting beats and holds", () => {
  const motion = { driver: "rotor", durationMs: 800, poses: [0, 200, 400, 780].map(atMs => ({
    atMs, changes: [{ part: "rotor", angle: atMs * 360 / 800 }, { part: "float", dy: atMs === 780 ? 3 : 0 }],
  })) };
  expect(periodicPoses(motion).poses.at(-1)).toEqual({ atMs: 600, changes: [
    { part: "rotor", angle: 270 }, { part: "float", dy: 3 },
  ] });
  expect(periodicPoses({ ...motion, beatTimes: [780] }).poses.at(-1)?.atMs).toBe(780);
  expect(periodicPoses({ ...motion, poses: motion.poses.map(p => ({ ...p, ease: "hold" })) }).poses.at(-1)?.atMs).toBe(780);
  expect(motion.poses.at(-1)?.atMs).toBe(780);
});

test.skipIf(!asepriteExecutable())("an unchanged castle blocked by an old route resumes from its intent and publishes native files", async () => {
  const studio = makeTestStudio();
  const previousReviewer = process.env.PIXELFORGE_ASEPRITE_REVIEW_CODEX_PATH;
  delete process.env.PIXELFORGE_ASEPRITE_REVIEW_CODEX_PATH;
  const model = { id: "castle-fixture", fingerprint: "c".repeat(64) };
  const active = spyOn(pi, "activePlannerModel").mockReturnValue(model);
  const planner = spyOn(pi, "runPlanner").mockImplementation(async input => {
    expect(input.toolName).toBe("submit_aseprite_geometry");
    expect(input.context).toMatchObject({ profile: "environment", production: "building", size: 64 });
    const { pivot, parts, materials } = hingedDrawing;
    return { value: input.schema.parse({ drawing: { pivot, parts, materials } }), model, draftsReviewed: 0 };
  });
  try {
    const project = createProject(studio.db, studio.clock, { name: "Castle", pixelEnginePreference: "aseprite" });
    const brief = PlanBrief.parse({ prompt: "生成一个城堡", locale: "zh-CN" });
    const old = spyOn(asepriteEngine, "supports").mockReturnValue(false);
    const blocked = await createAssetPlan(studio, project.id, brief, {
      summary: "Castle", assets: [{ key: "castle", name: "蓝顶石城堡", profile: "environment",
        production: "building", description: "Blue roofs, two stone towers", size: 64 }],
    }).finally(() => old.mockRestore());
    expect(blocked.plan.slots[0]!.blockedBy).toEqual(["capability_unavailable"]);
    const id = enqueueCreation(studio, project.id, { ...brief, previousPlanId: blocked.planId }, crypto.randomUUID(), false);
    const runner = studio.runner();
    await runner.runOnce();
    const job = studio.queue.getForProject(project.id, id);
    expect(job.error_json).toBeNull();
    const { batchId } = JSON.parse(job.result_json!);
    expect(batchId).toBeTruthy();
    expect(planner).not.toHaveBeenCalled();
    await runner.runOnce();
    const result = workspaceSummary(studio.db, project.id, { batchId });
    expect(result.jobs[0]!.error).toBeNull();
    expect(result.totals.passed).toBe(1);
    expect(planner).toHaveBeenCalledTimes(1);
    const artifact = result.variants[0]!.artifact!;
    expect(readAsepriteHeader(await studio.blobs.read(artifact.sourceFiles![0]!.sha256))).toEqual({ width: 64, height: 64, frames: 1 });
  } finally {
    if (previousReviewer !== undefined) process.env.PIXELFORGE_ASEPRITE_REVIEW_CODEX_PATH = previousReviewer;
    planner.mockRestore(); active.mockRestore(); studio.cleanup();
  }
}, 35_000);

test("geometry authoring preserves requested beats and duration, and animates the real joint", () => {
  const schema = geometryDraftSchema(hingedSpec);
  expect(schema.safeParse({ drawing: hingedDrawing }).success).toBe(true);
  expect(geometryDraftSchema(spec).safeParse({ drawing: hingedDrawing }).success).toBe(false);
  const motion = hingedDrawing.motion!;
  const { motion: _, ...composition } = hingedDrawing;
  expect(schema.safeParse({ drawing: composition }).success).toBe(false);
  const drafting = geometryDraftSchema(hingedSpec, () => composition, true);
  expect(drafting.safeParse({ drawing: composition }).success).toBe(true);
  const completed = drafting.parse({ motion });
  expect(resolveGeometryDraft(completed, composition)).toEqual(hingedDrawing);
  const noMotion = { ...hingedDrawing, motion: { ...motion, poses: motion.poses.map(pose => ({ ...pose, changes: [] })) } };
  expect(schema.safeParse({ drawing: noMotion }).success).toBe(false);
  const compiled = compileAsepriteGeometry(hingedDrawing, hingedSpec);
  expect(compiled.frames).toHaveLength(8);
  expect(compiled.frames.reduce((total, frame) => total + frame.durationMs, 0)).toBe(720);
  expect(compiled.frames.flatMap(frame => frame.beat ?? [])).toEqual([0, 1, 2]);
  expect(compiled.frames.every(frame => JSON.stringify(frame.ops[0]) === JSON.stringify(compiled.frames[0]!.ops[0]))).toBe(true);
  expect(compiled.frames.find(frame => frame.beat === 0)?.ops[1]?.[0]).toMatchObject({
    kind: "polyline", points: expect.arrayContaining([{ x: 12, y: 14 }]),
  });
  expect(compiled.frames.at(-1)?.ops[1]).toEqual(compiled.frames[0]!.ops[1]);
});

test("a visual review can retime the cited pose and edit only the observed layer", () => {
  const review: VisualReview = {
    findings: [{ target: "motion:lid", frame: 2, issue: "The lid still obscures the opening." },
      { target: "timing", frame: 3, issue: "Hold the visible flash before the lid closes." }],
    colors: [], shapes: [], poses: [{ atMs: 180, name: "lid", field: "angle", value: -55 }],
    timing: [{ atMs: 270, newTimeMs: 310 }], durationMs: null,
  };
  const patch = applyVisualPatch(hingedDrawing, review, hingedSpec, 8);
  expect(patch?.edits).toBe(2);
  expect(patch?.drawing.parts).toEqual(hingedDrawing.parts);
  expect(patch?.drawing.materials).toEqual(hingedDrawing.materials);
  expect(patch?.drawing.motion?.beatTimes).toEqual([180, 310, 480]);
  expect(patch?.drawing.motion?.poses[1]?.changes[0]).toMatchObject({ part: "lid", angle: -55 });
  expect(hingedDrawing.motion?.poses[1]?.changes[0]).toMatchObject({ part: "lid", angle: -40 });
  expect(applyVisualPatch(hingedDrawing, { ...review, poses: [{ atMs: 180, name: "case", field: "dx", value: 1 }] }, hingedSpec, 8)).toBeNull();
  expect(applyVisualPatch(hingedDrawing, { ...review, timing: [{ atMs: 270, newTimeMs: 480 }] }, hingedSpec, 8)).toBeNull();

  const unapprovedColor = {
    ...review,
    findings: [...review.findings, { target: "material:bronze", frame: 1, issue: "Use a warmer highlight." }],
    colors: [{ name: "bronze", tone: "light" as const, color: "#ff7f00" }],
  };
  const partial = selectVisualPatch(hingedDrawing, unapprovedColor, hingedSpec, 8);
  expect(partial).toMatchObject({ partial: true, edits: 2, drawing: patch?.drawing, findings: review.findings });
  expect(selectVisualPatch(hingedDrawing, {
    ...review, timing: [...review.timing, { atMs: 480, newTimeMs: 310 }],
  }, hingedSpec, 8)).toMatchObject({ partial: true, edits: 1, drawing: { motion: { beatTimes: [180, 270, 480] } } });

  const route = routeEngine(hingedSpec, "aseprite", true, { codexPath: "codex" })!;
  expect(route.version).toEndWith("+agent-art.5");
  expect(route.modelRuns).toBe(2);
  expect(route.configurationHash).not.toBe(routeEngine(hingedSpec, "aseprite", true, { codexPath: "another-reviewer" })?.configurationHash);
  expect(lockedEngine(route, hingedSpec)?.id).toBe("aseprite");
});

test("native sources download by approved revision and cannot be extracted via an image or other project", async () => {
  const studio = makeTestStudio();
  const api = buildApi(studio);
  try {
    const create = async (name: string) => (await api.inject({ method: "POST", url: "/api/v1/projects", payload: { name } })).json().project.id as string;
    const projectId = await create("Source");
    const otherId = await create("Unrelated");
    const asset = createAsset(studio.db, studio.clock, { projectId, family: "item", kind: "misc", name: "Signal lantern" });
    const image = createImage(32, 32);
    fillRect(image, 10, 11, 8, 8, [221, 108, 54, 255]);
    const png = await studio.blobs.putBytes(encodePng(image));
    // Only the API registration is exercised here. Real native pixels are covered by the executable-gated test.
    const source = new Uint8Array(144);
    const view = new DataView(source.buffer);
    view.setUint32(0, source.byteLength, true);
    view.setUint16(4, 0xa5e0, true);
    for (const [offset, value] of [[6, 1], [8, 32], [10, 32], [128, 16], [132, 0xf1fa]] as const) view.setUint16(offset, value, true);
    expect(readAsepriteHeader(source)).toEqual({ width: 32, height: 32, frames: 1 });
    expect(readAsepriteHeader(source.subarray(0, -1))).toBeNull();
    const stored = await studio.blobs.putBytes(source);
    const revision = publishRevision(studio.db, studio.clock, {
      projectId, assetId: asset.id, origin: "generation", styleRevisionId: null,
      payload: { itemKey: "signal-lantern", representations: [{ role: "world", state: "default", fileId: "prop",
        rect: [0, 0, 32, 32], sourceOffset: [0, 0], logicalSize: [32, 32], pivot: [14, 23] }] },
      files: [
        { fileKey: "prop", role: "normalized", idx: 0, blob: { ...png, mime: "image/png", modality: "raster", metadata: { width: 32, height: 32 } } },
        { fileKey: "aseprite-source", role: "editable-source", idx: 0,
          blob: { ...stored, mime: "application/octet-stream", modality: "data", metadata: { format: "aseprite" } } },
      ],
    });
    const fileId = revision.files.find(file => file.role === "editable-source")!.id;
    const relative = `/media/${fileId}/download?format=aseprite`;
    const download = `/api/v1/projects/${projectId}${relative}`;
    expect((await api.inject(download)).statusCode).toBe(422);
    reviewRevision(studio.db, studio.clock, { projectId, assetId: asset.id, revisionId: revision.id, reason: null,
      expectedActiveRevisionId: null, decision: "approve" });
    const response = await api.inject(download);
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-disposition"]).toContain(".aseprite");
    expect(response.rawPayload.equals(source)).toBe(true);
    expect((await api.inject(`/api/v1/projects/${otherId}${relative}`)).statusCode).toBe(404);
    expect((await api.inject(download.replace("format=aseprite", "format=png"))).statusCode).toBe(415);
  } finally {
    await api.close();
    studio.cleanup();
  }
});

test.skipIf(!asepriteExecutable())("isolated native sessions reopen editable still and animated sources", async () => {
  const studio = makeTestStudio();
  try {
    const animated = { ...spec, form: "clip", frameCount: 2, animation: { playback: "loop" } } satisfies AssetSpec;
    const stagingDir = studio.config.paths.staging;
    const [runtime, concurrent] = await Promise.all([checkAseprite(stagingDir), checkAseprite(stagingDir)]);
    expect(runtime.available).toBe(true);
    expect(concurrent).toBe(runtime);
    expect(await checkAseprite(stagingDir)).toBe(runtime);
    const unavailable = path.join(studio.config.paths.dataDir, "occupied");
    await writeFile(unavailable, "");
    expect(await checkAseprite(unavailable)).toEqual({ available: false, reason: "aseprite_probe_failed" });
    const choice = routeEngine(animated, "aseprite", true)!;
    expect(choice.version).toEndWith("+agent-art.4");
    expect(lockedEngine({ ...choice, version: "aseprite/pebbly-0.8.5+agent-art.2" }, animated)).toBeDefined();
    const legacy = lockedEngine({ ...choice, version: "aseprite/pebbly-0.8.5+agent-art.1" }, animated)!;
    const signal = AbortSignal.timeout(40_000);
    const [still, graphic] = await Promise.all([
      renderAseprite(drawing, spec, stagingDir, signal, runtime.version),
      legacy.generate({ type: "aseprite/1", runtimeVersion: runtime.version, drawing: {
        ...drawing, frames: [...drawing.frames, { durationMs: 140, changes: [{ layer: 1, dx: 2 }] }],
      } }, animated, { workDir: path.join(stagingDir, ...Array(5).fill("d".repeat(60))), stagingDir, signal, dependencies: [],
        async readDependency() { throw new Error("Unexpected dependency"); } }),
    ]);
    expect(readAsepriteHeader(still.graphic.sourceFiles![0]!.bytes)).toEqual({ width: 32, height: 32, frames: 1 });
    expect(readAsepriteHeader(graphic.sourceFiles![0]!.bytes)).toEqual({ width: 32, height: 32, frames: 2 });
    expect(graphic.preview?.frames.map(frame => frame.durationMs)).toEqual([100, 140]);
    expect(graphic.preview?.playback).toBe("loop");
    expect(await readdir(stagingDir)).toEqual([]);
  } finally { studio.cleanup(); }
}, 45_000);

test.skipIf(!asepriteExecutable())("geometry sources preserve editable parts, the timeline and visible poses in native Aseprite", async () => {
  const studio = makeTestStudio();
  try {
    const stagingDir = studio.config.paths.staging;
    const runtime = await checkAseprite(stagingDir);
    const engine = lockedEngine(routeEngine(hingedSpec, "aseprite", true)!, hingedSpec)!;
    const graphic = await engine.generate({ type: "aseprite/2", runtimeVersion: runtime.version, drawing: hingedDrawing }, hingedSpec,
      { workDir: stagingDir, stagingDir, signal: AbortSignal.timeout(30_000), dependencies: [],
        async readDependency() { throw new Error("Unexpected dependency"); } });
    expect(readAsepriteHeader(graphic.sourceFiles![0]!.bytes)).toEqual({ width: 32, height: 32, frames: 8 });
    expect(graphic.preview?.frames.reduce((total, frame) => total + frame.durationMs!, 0)).toBe(720);
    expect(graphic.preview?.playback).toBe("once");
    expect(graphic.metadata).toMatchObject({ authoredLayers: ["case", "lid"], motionDriver: "lid" });
  } finally { studio.cleanup(); }
}, 35_000);

test.skipIf(!asepriteExecutable())("visual review failure and Worker interruption both deliver the saved native draft", async () => {
  const studio = makeTestStudio();
  const api = buildApi(studio);
  const reviewerVariable = "PIXELFORGE_ASEPRITE_REVIEW_CODEX_PATH";
  const previousReviewer = process.env[reviewerVariable];
  process.env[reviewerVariable] = path.join(studio.config.paths.dataDir, "missing-codex.exe");
  const model = { id: "art-fixture", fingerprint: "a".repeat(64) };
  const planner = spyOn(pi, "runPlanner").mockImplementation(async input => {
    expect(input.draftLimit).toBe(1);
    const value = input.schema.parse({ drawing: hingedDrawing });
    expect(await input.reviewDraft?.(value)).toMatchObject({ score: 0 });
    return { value, model, draftsReviewed: 1 };
  });
  const activeModel = spyOn(pi, "activePlannerModel").mockReturnValue(model);
  const updatePart = studio.queue.updatePart.bind(studio.queue);
  let expireAfterSave = false;
  const update = spyOn(studio.queue, "updatePart").mockImplementation((...args) => {
    const row = updatePart(...args);
    if (expireAfterSave && row.remote_state === "completed" &&
        JSON.parse(row.processed_json ?? "{}").recipe?.visualReview?.status === "interrupted") {
      expireAfterSave = false;
      studio.clock.advance(31_000);
    }
    return row;
  });
  try {
    saveSettings(studio, { revision: null, chat: {
      provider: "Fixture", baseUrl: "http://127.0.0.1:9", modelId: model.id,
    } });
    for (const outcome of ["unavailable", "interrupted"] as const) {
      const project = createProject(studio.db, studio.clock, { name: outcome, pixelEnginePreference: "aseprite" });
      const { key, name, description, profile, size, frameCount, animation } = hingedSpec;
      const { planId, plan } = await createAssetPlan(studio, project.id,
        PlanBrief.parse({ prompt: description, locale: "en", palette: spec.palette.colors }), {
          summary: name, assets: [{ key, name, description, profile, size, frameCount, animation: { ...animation, playback: "loop" } }],
        });
      const slot = plan.slots[0]!;
      expect(slot.engine).toMatchObject({ id: "aseprite", version: "aseprite/pebbly-0.8.5+agent-art.5", modelRuns: 2 });
      const { job } = requestPlanRun(studio, project.id, { planId, digest: plan.digest, slotIds: [slot.id] }, outcome);
      const callsBefore = planner.mock.calls.length;
      expireAfterSave = outcome === "interrupted";
      expect(await studio.runner().runOnce()).toBe(true);
      if (outcome === "interrupted") {
        expect(studio.queue.parts(job.id)[0]).toMatchObject({ remote_state: "completed", submit_count: 2 });
        expect(await studio.runner().runOnce()).toBe(true);
      }
      expect(planner.mock.calls.length).toBe(callsBefore + 1);
      const run = readRun(studio, project.id, job.id);
      expect(run.job.state).toBe("succeeded");
      expect(studio.telemetry.list({ jobId: job.id, limit: 100 }).entries.filter(event => event.name === "slot.fallback_recipe_saved")).toHaveLength(1);
      const artifact = run.slots[0]!.artifact!;
      const revision = getRevision(studio.db, project.id, artifact.revisionId);
      expect(revision.technicalReport).toMatchObject({ qa: { visualReview: { status: outcome, edits: 0 } } });
      const media = "/api/v1/projects/" + project.id + "/media/";
      const gif = await api.inject(media + artifact.fileId + "/download?format=gif");
      expect(gif.statusCode).toBe(200);
      expect(await sharp(gif.rawPayload, { animated: true }).metadata()).toMatchObject({ pages: 8, pageHeight: 32, loop: 0 });
      const native = await api.inject(media + artifact.sourceFiles![0]!.fileId + "/download?format=aseprite");
      expect(native.statusCode).toBe(200);
      expect(readAsepriteHeader(native.rawPayload)).toEqual({ width: 32, height: 32, frames: 8 });
    }
  } finally {
    update.mockRestore();
    planner.mockRestore();
    activeModel.mockRestore();
    if (previousReviewer === undefined) delete process.env[reviewerVariable];
    else process.env[reviewerVariable] = previousReviewer;
    await api.close();
    studio.cleanup();
  }
}, 45_000);

test.skipIf(!asepriteExecutable())("home launch mixes a novel subject, authored character motion and specialized atlases through download", async () => {
  const studio = makeTestStudio();
  const api = buildApi(studio);
  const previousReviewer = process.env.PIXELFORGE_ASEPRITE_REVIEW_CODEX_PATH;
  delete process.env.PIXELFORGE_ASEPRITE_REVIEW_CODEX_PATH;
  const headers = process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN ? { authorization: "Bearer " + process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN } : {};
  const model = { id: "routing-fixture", fingerprint: "b".repeat(64) };
  const active = spyOn(pi, "activePlannerModel").mockReturnValue(model);
  const assets = [
    { key: "oracle", profile: "other", name: "折光潮汐仪", description: "Brass hinged plates", archetype: "tide-oracle" },
    { key: "shell", profile: "character", production: "creature", name: "铜贝兽", description: "Hinged shell opens east",
      actions: ["chant"], directions: ["E"], frameCount: 8 },
    { key: "horizon", profile: "environment", production: "background", name: "星湖", description: "Night and lake shore" },
    { key: "runes", profile: "ui", production: "glyphs", name: "天文符号", description: "Two bitmap symbols", glyphs: "☽✦" },
  ];
  const planner = spyOn(pi, "runPlanner").mockImplementation(async input => {
    const accept = (draft: unknown) => ({ value: input.schema.parse(draft), model, draftsReviewed: 0 });
    if (input.toolName === "submit_asset_intent") {
      const wrong = { ...assets[0], production: "building" };
      expect(input.schema.safeParse({ summary: "Bad type", assets: [wrong] }).success).toBe(false);
      return accept({ summary: "星湖", assets });
    }
    if (input.toolName === "submit_background_layers") return accept({
      far: [{ op: "rect", x: 0, y: 0, w: 32, h: 32, color: "#111122" }],
      middle: [{ op: "rect", x: 0, y: 12, w: 32, h: 20, color: "#334488" }],
      near: [{ op: "rect", x: 0, y: 23, w: 16, h: 9, color: "#335522" }],
    });
    if (input.toolName === "submit_glyph_grids") return accept({ color: "#ddaa77", glyphs: [
      { character: "☽", rows: [".##", "#..", "#..", "#..", ".##"] },
      { character: "✦", rows: [".#.", ".#.", "###", ".#.", ".#."] },
    ] });
    expect(input.toolName).toBe("submit_aseprite_geometry");
    const { pivot, materials, parts, motion } = hingedDrawing;
    if ((input.context as { profile: string }).profile === "character") {
      expect(input.context).toMatchObject({ variant: { direction: "E", action: "chant" }, playback: "loop" });
      return accept({ drawing: { pivot, materials, parts, motion: { ...motion, beatTimes: undefined } } });
    }
    expect(input.context).toMatchObject({ profile: "other", archetype: "tide-oracle" });
    return accept({ drawing: { pivot, materials, parts } });
  });
  try {
    const project = createProject(studio.db, studio.clock, { name: "星湖", pixelEnginePreference: "aseprite" });
    const brief = PlanBrief.parse({ prompt: "星湖素材包，折光潮汐仪、铜贝兽、星湖背景、天文符号", locale: "zh-CN" });
    const id = enqueueCreation(studio, project.id, brief, crypto.randomUUID(), false);
    const worker = studio.runner();
    await worker.runOnce();
    const job = studio.queue.getForProject(project.id, id);
    expect(job.error_json).toBeNull();
    const { batchId } = JSON.parse(job.result_json!);
    expect(batchId).toBeTruthy();
    await worker.runOnce();
    const result = workspaceSummary(studio.db, project.id, { batchId });
    expect(result.jobs[0]!.error).toBeNull();
    expect(result.totals.passed).toBe(4);
    const outputs = result.variants.map(row => row.artifact!);
    const clip = outputs.find(output => output.preview?.kind === "animation")!;
    expect(clip.preview?.playback).toBe("loop");
    expect(outputs.filter(output => output.sourceFiles?.length)).toHaveLength(2);
    expect(readAsepriteHeader(await studio.blobs.read(clip.sourceFiles![0]!.sha256))?.frames).toBe(8);
    expect(outputs.find(output => output.preview?.kind === "layers")?.preview?.frames.map(frame => frame.name))
      .toEqual(["composite", "far", "middle", "near"]);
    const base = "/api/v1/projects/" + project.id + "/media/";
    for (const output of outputs) {
      const format = output === clip ? "gif" : "png";
      const response = await api.inject({ url: base + output.fileId + "/download?format=" + format, headers });
      expect(response.statusCode).toBe(200);
      const info = await sharp(response.rawPayload, { animated: true }).metadata();
      expect(info.format).toBe(format);
      if (output === clip) expect(info).toMatchObject({ pages: 8, loop: 0 });
    }
  } finally {
    if (previousReviewer !== undefined) process.env.PIXELFORGE_ASEPRITE_REVIEW_CODEX_PATH = previousReviewer;
    planner.mockRestore(); active.mockRestore(); await api.close(); studio.cleanup();
  }
}, 45_000);

test.skipIf(!asepriteExecutable())("manual repair replays an approved native still and retains the editable source",async()=>{
  const studio=makeTestStudio();
  const model={id:"native-repair",fingerprint:"c".repeat(64)};
  const active=spyOn(pi,"activePlannerModel").mockReturnValue(model);
  const planner=spyOn(pi,"runPlanner").mockImplementation(async input=>{
    const {pivot,parts,materials}=hingedDrawing;
    return {value:input.schema.parse({drawing:{pivot,parts,materials}}),model,draftsReviewed:0};
  });
  const keys=["PIXELFORGE_VISUAL_REVIEW_ENGINES","PIXELFORGE_VISUAL_REVIEW_CODEX_PATH","PIXELFORGE_ASEPRITE_REVIEW_CODEX_PATH"];
  const previous=keys.map(k=>process.env[k]);
  for(const k of keys)delete process.env[k];
  try{
    const project=createProject(studio.db,studio.clock,{name:"Manual repair",pixelEnginePreference:"aseprite"});
    const {name,key,description,size,profile}=spec;
    const {planId,plan}=await createAssetPlan(studio,project.id,PlanBrief.parse({prompt:description,locale:"en"}),
      {summary:name,assets:[{name,key,description,size,profile}]});
    const {job}=requestPlanRun(studio,project.id,{planId,digest:plan.digest,slotIds:[plan.slots[0]!.id]},"native-source");
    await studio.runner().runOnce();
    const id=readRun(studio,project.id,job.id).slots[0]!.artifact!.revisionId;
    process.env.PIXELFORGE_VISUAL_REVIEW_ENGINES="aseprite";
    process.env.PIXELFORGE_VISUAL_REVIEW_CODEX_PATH=process.execPath;
    const {manualSource,nativePreview}=await import("../review/native-repair");
    const {saveProof}=await import("../review/repair");
    const src=manualSource(studio,project.id,id);
    if(!src.native)throw Error("Expected native geometry");
    const {queueTool,toolPlan}=await import("../../execution/tool-plan");
    const {input,digest,budget}=toolPlan(studio,project.id,{tool:"repair",revision:id});
    queueTool(studio,project.id,{input,digest,budget},"native-review");
    let calls=0;
    const preview=await nativePreview({...studio,...studio.queue.claim("native")!,signal:AbortSignal.timeout(12000),
      workDir:studio.config.paths.staging,checkpoint(){}},src,()=>{calls++},async()=>({
        findings:[{target:"material:bronze",frame:1,issue:"Warm the lantern light."}],
        colors:[{name:"bronze",tone:"light",color:"#ffda91"}],timing:[],durationMs:null,poses:[],shapes:[]
      }));
    expect(calls).toBe(1);
    const candidate=await saveProof(studio,project.id,preview.proof,preview.key);
    expect(candidate.status).toBe("candidate");
    const source=candidate.files.find(f=>f.fileKey==="aseprite-source")!;
    expect(readAsepriteHeader(await studio.blobs.read(source.sha256))).toEqual({width:32,height:32,frames:1});
  }finally{
    keys.forEach((key,i)=>{if(previous[i]===undefined)delete process.env[key];else process.env[key]=previous[i]});
    active.mockRestore();planner.mockRestore();studio.cleanup();
  }
},30000);

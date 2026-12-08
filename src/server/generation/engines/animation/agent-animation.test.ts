import { expect, spyOn, test } from "bun:test";
import sharp from "sharp";
import * as pi from "@/agent/pi-session";
import { PlanBrief, type AssetSpec } from "@/contracts/asset-plan";
import { buildApi } from "../../../api";
import { createProject } from "../../../catalog/catalog";
import { makeTestStudio } from "../../../testing";
import { renderAgentAnimation } from "./agent-animation";
import { createAssetPlan, readRun, requestPlanRun } from "../../planning/asset-harness";

const identity = { id: "motion-fixture", fingerprint: "a".repeat(64) };
const stageFrames = { charge: 59, release: 77, impact: 61, dissipate: 76 } as const;
const shape = {
  pivot: { x: 32, y: 32 },
  parts: [{ name: "flame", ops: [{ op: "rect", x: 8, y: 26, w: 8, h: 12, color: "#fe620f" }] }],
};

function drawing(count: number, endTransparent = false) {
  return { ...shape, frames: Array.from({ length: count }, (_, index) => ({
    durationMs: 30,
    changes: [{ part: "flame", dx: index % 43, ...(endTransparent && index === count - 1 ? { hidden: true } : {}) }],
  })) };
}

test("the Agent chooses a different frame count for each stage, and all 273 frames reach the delivered GIF", async () => {
  const studio = makeTestStudio();
  const api = buildApi(studio);
  const activeModel = spyOn(pi, "activePlannerModel").mockReturnValue(identity);
  const planner = spyOn(pi, "runPlanner").mockImplementation(async input => {
    const { spec } = input.context as { spec: AssetSpec };
    expect(spec.frameCount).toBeUndefined();
    expect(input.instruction).toContain("Omit durationMs on ordinary frames");
    const phase = spec.variant.effectStage as keyof typeof stageFrames;
    const draft = drawing(stageFrames[phase], phase === "dissipate");
    return { value: input.schema.parse({ ...draft, frames: draft.frames.map(({ changes }) => ({ changes })) }), model: identity, draftsReviewed: 0 };
  });
  try {
    const project = createProject(studio.db, studio.clock, { name: "Adaptive motion" });
    const plan = await createAssetPlan(studio, project.id, PlanBrief.parse({ prompt: "Test a staged fire effect.", locale: "en" }), {
      summary: "Staged fire", assets: [{ key: "fire", name: "Fire", description: "Burn and fade", production: "skill-effect", profile: "effect",
        size: 64, effect: { element: "fire" }, variants: Object.entries(stageFrames)
          .map(([effectStage, count]) => ({ key: effectStage, label: effectStage, effectStage, stageDurationMs: count * 30 })) }],
    });
    const { job } = requestPlanRun(studio, project.id, { planId: plan.planId, digest: plan.plan.digest, slotIds: ["fire:sequence"] }, "adaptive-motion");
    expect(await studio.runner().runOnce()).toBe(true);
    const run = readRun(studio, project.id, job.id);
    expect(run.job.state).toBe("succeeded");
    const out = run.slots.find(slot => slot.id === "fire:sequence")!.artifact!;
    expect(out.preview?.stages?.map(stage => stage.frameCount)).toEqual(Object.values(stageFrames));
    expect(out.preview?.frames).toHaveLength(273);
    expect(out.preview?.frames.every(frame => frame.durationMs === 30)).toBe(true);
    const response = await api.inject({
      url: "/api/v1/projects/" + project.id + "/media/" + out.fileId + "/download?format=gif",
      headers: process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN
        ? { authorization: "Bearer " + process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN } : {},
    });
    expect(response.statusCode).toBe(200);
    const gif = await sharp(response.rawPayload, { animated: true }).metadata();
    expect(gif).toMatchObject({ pages: 273, pageHeight: 64, hasAlpha: true });
    expect(gif.delay?.reduce((sum, ms) => sum + ms, 0)).toBe(273 * 30);
    const last = out.preview!.frames.at(-1)!;
    const [left, top, width, height] = last.rect;
    const pixels = await sharp(await studio.blobs.read(out.sha256)).extract({ left, top, width, height }).ensureAlpha().raw().toBuffer();
    expect(pixels.every((channel, index) => index % 4 !== 3 || channel === 0)).toBe(true);
  } finally {
    planner.mockRestore();
    activeModel.mockRestore();
    await api.close();
    studio.cleanup();
  }
});

test("raster animation honors an explicit count beyond ten and preserves positive holds even at uneven stage timing", () => {
  const spec: AssetSpec = { key: "fire", name: "Fire", description: "Vary the flame", profile: "effect", production: "skill-effect",
    size: 64, form: "clip", frameCount: 14, palette: { policy: "guided", colors: [] },
    variant: { key: "charge", label: "Charge", effectStage: "charge", stageDurationMs: 121 } };
  const geometry = drawing(14);
  geometry.frames[0]!.durationMs = 1;
  geometry.frames[1]!.durationMs = 600;
  const generated = renderAgentAnimation({ type: "agent-animation/1", drawing: geometry }, spec);
  const durations = generated.preview?.frames.map(frame => frame.durationMs!) ?? [];
  expect(durations).toHaveLength(14);
  expect(durations.every(ms => ms > 0)).toBe(true);
  expect(durations.reduce((sum, ms) => sum + ms, 0)).toBe(121);
  const stageHolds = (middle?: number) => renderAgentAnimation({ type: "agent-animation/1", drawing: { ...shape,
    frames: drawing(3).frames.map(({ changes }, i) => ({ changes, ...(i === 1 && { durationMs: middle }) })),
  } }, { ...spec, frameCount: 3 }).preview!.frames.map(frame => frame.durationMs);
  expect(stageHolds()).toEqual([40, 41, 40]);
  expect(stageHolds(70)).toEqual([26, 70, 25]);
  expect(stageHolds(600)).toEqual([1, 119, 1]);
  expect(() => renderAgentAnimation({ type: "agent-animation/1", drawing: drawing(13) }, spec)).toThrow();
});

test("a continuous prop clip checks each promised beat in order and stores its frame in metadata", () => {
  const spec: AssetSpec = { key: "gate", name: "Gate", description: "Gate opening", profile: "prop", size: 64, form: "clip",
    animation: { playback: "once", beats: ["closed", "opening", "open"] },
    palette: { policy: "guided", colors: [] }, variant: { key: "default", label: "Gate" } };
  const recipe = { type: "agent-animation/1", drawing: { ...shape, frames: drawing(5).frames.map((frame, index) => ({
    ...frame, ...(index % 2 === 0 && { beat: index / 2 }),
  })) } };
  recipe.drawing.parts = [...shape.parts, { name: "latch", ops: [{ op: "rect", x: 18, y: 29, w: 3, h: 3, color: "#ffbe56" }] }];
  expect(() => renderAgentAnimation({ ...recipe, drawing: { ...recipe.drawing, frames: recipe.drawing.frames.slice(0, 4) } }, spec)).toThrow();
  const output = renderAgentAnimation(recipe, spec);
  expect(output.preview).toMatchObject({ kind: "animation", playback: "once" });
  expect(output.metadata?.animationBeats).toEqual([{ label: "closed", frame: 0 }, { label: "opening", frame: 2 }, { label: "open", frame: 4 }]);
  const fade = { ...spec, animation: { playback: "once" as const, beats: ["closed", "opening", "empty"] } };
  const last = { durationMs: 30, beat: 2, changes: ["flame", "latch"].map(part => ({ part, dx: 0, hidden: true })) };
  const cleared = renderAgentAnimation({ ...recipe, drawing: { ...recipe.drawing, frames: [...recipe.drawing.frames.slice(0, 4), last] } }, fade);
  expect(cleared.metadata?.animationBeats).toContainEqual({ label: "empty", frame: 4 });
});

test("the library exposes a generated prop clip's frame timing without a crop in its revision payload", async () => {
  const studio = makeTestStudio();
  const api = buildApi(studio);
  const activeModel = spyOn(pi, "activePlannerModel").mockReturnValue(identity);
  const fixture = spyOn(pi, "runPlanner").mockImplementation(async input => ({
    value: input.schema.parse({ ...drawing(5), parts: [...shape.parts,
      { name: "trim", ops: [{ op: "rect", x: 18, y: 29, w: 3, h: 3, color: "#ffbe56" }] }] }),
    model: identity, draftsReviewed: 0,
  }));
  try {
    const project = createProject(studio.db, studio.clock, { name: "A moving prop in the library" });
    const { planId, plan } = await createAssetPlan(studio, project.id, PlanBrief.parse({ prompt: "A gate opening.", locale: "en" }), {
      summary: "Gate clip", assets: [{ key: "gate", name: "Gate", description: "Gate opens", size: 64, profile: "prop",
        animation: { playback: "once" } }],
    });
    const { job } = requestPlanRun(studio, project.id, { planId, digest: plan.digest, slotIds: ["gate:default"] }, "moving-prop-preview");
    expect(await studio.runner().runOnce()).toBe(true);
    const artifact = readRun(studio, project.id, job.id).slots[0]!.artifact!;
    expect(artifact.preview?.frames).toHaveLength(5);
    const response = await api.inject({
      url: "/api/v1/assets/search?projectId=" + project.id + "&motion=animated",
      headers: process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN ? { authorization: "Bearer " + process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN } : {},
    });
    expect(response.json()).toMatchObject({ total: 1, assets: [{ coverFileId: artifact.fileId,
      coverAnimationFileId: artifact.metadataFileId, motion: "animated" }] });
    expect(response.json().assets[0].coverFrame).toBeUndefined();
  } finally {
    fixture.mockRestore();
    activeModel.mockRestore();
    await api.close();
    studio.cleanup();
  }
});

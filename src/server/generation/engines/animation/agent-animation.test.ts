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
    expect(input.instruction).toContain("Choose frame count and hold times");
    const phase = spec.variant.effectStage as keyof typeof stageFrames;
    return { value: input.schema.parse(drawing(stageFrames[phase], phase === "dissipate")), model: identity, draftsReviewed: 0 };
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
  expect(() => renderAgentAnimation({ type: "agent-animation/1", drawing: drawing(13) }, spec)).toThrow();
});

import { expect, spyOn, test } from "bun:test";
import * as pi from "@/agent/pi-session";
import { deserialize, validate } from "@openbone/core";
import { Skeleton, seekAnimation } from "@openbone/runtime";
import type { AssetSpec } from "@/contracts/asset-plan";
import { FarmLayout } from "@/contracts/farm-layout";
import { CornerTilesetPayload, TilemapPayload } from "@/contracts/world";
import { renderAgentAutotile } from "./pixelbolt/agent-autotile";
import { renderAgentMap, validateMapInputs } from "./map/agent-map";
import { selectMotionStudy } from "@/agent/motion-studies";
import { planAgentRig, renderAgentRig } from "./animation/agent-rig";

const base: AssetSpec = { key: "fixture", name: "Fixture", profile: "tile", form: "tile", production: "autotile",
  description: "Drawing fixture for the Agent IR", size: 16, palette: { policy: "guided", colors: [] }, variant: { key: "default", label: "Default" } };
const rect = (x: number, y: number, w: number, h: number, color: string) => ({ op: "rect", x, y, w, h, color });
const digest = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
const terrain = { type: "agent-autotile/1", drawing: { materials: [
  { terrainId: "a", name: "A", color: "#496d49", ops: [rect(0, 0, 16, 16, "#496d49"), rect(3, 5, 2, 2, "#72995c"), rect(9, 11, 2, 1, "#72995c")] },
  { terrainId: "b", name: "B", color: "#256389", ops: [rect(0, 0, 16, 16, "#256389"), rect(4, 6, 3, 1, "#80bbbd"), rect(12, 9, 2, 2, "#80bbbd")] },
], transition: { profile: [0, 0.20, 0.48, 0.82, 1], width: 0.1, landRim: "#b8b26d", otherRim: "#3d88a4" } } };

test("compiles original autotile layers into all masks and checks both directions of every compatible pixel join", () => {
  const output = renderAgentAutotile(terrain, base);
  const payload = CornerTilesetPayload.parse(output.catalog?.payload);
  expect(payload.tiles.map(tile => tile.mask)).toEqual(Array.from({ length: 16 }, (_, index) => index));
  expect(payload.diagonals).toEqual({ mask5: "separate", mask10: "separate" });
  expect(output.metadata?.seams).toEqual({ compatibleJoins: 128, mismatches: 0 });
  expect(() => renderAgentAutotile({ ...terrain, drawing: { ...terrain.drawing, transition: { ...terrain.drawing.transition,
    profile: [0, 0.6, 0.1, 0.8, 1] } } }, base)).toThrow();
});

test("publishes a structured map with connected roads and rejects a path across secondary terrain", async () => {
  const output = renderAgentAutotile(terrain, base);
  const metadata = new TextEncoder().encode(JSON.stringify(output.metadata));
  const spec = { ...base, profile: "map", form: "layout", production: "farm-map", layout: FarmLayout.parse({ columns: 12, rows: 10 }) } as const;
  const recipe = { type: "agent-map/1", drawing: { vertexRows: Array.from({ length: 11 }, () => "0000000000111"),
    entry: [2, 9], target: [6, 4], road: [[2, 9], [2, 6], [6, 6], [6, 4]], objects: [],
    roadArt: { width: 7, edge: "#61503b", surface: "#a58f5d", highlight: "#c3b178" } } };
  const context = { workDir: "", signal: new AbortController().signal, dependencies: [{ slotId: "land:default", assetId: "asset-land",
    revisionId: "revision-land", fileId: "file-land", sha256: digest(output.png), bytes: output.png.length, title: "Land",
    width: output.width, height: output.height, metadataSha256: digest(metadata) }],
    readDependency: async (_: string, format: "json" | "png") => format === "json" ? metadata : output.png };
  await validateMapInputs(spec, { dependencies: context.dependencies, readDependencyMetadata: async () => output.metadata });
  await expect(validateMapInputs(spec, { dependencies: context.dependencies, readDependencyMetadata: async () => ({}) }))
    .rejects.toMatchObject({ code: "coverage_incomplete" });
  await expect(validateMapInputs({ ...spec, size: 32 }, { dependencies: context.dependencies, readDependencyMetadata: async () => output.metadata }))
    .rejects.toMatchObject({ code: "coverage_incomplete" });
  const map = await renderAgentMap(recipe, spec, context);
  expect(TilemapPayload.parse(map.catalog?.payload)).toMatchObject({ size: [12, 10], passages: [{ from: "entry", to: "goal" }] });
  expect(map.preview?.frames.map(frame => frame.name)).toEqual(["composite", "terrain", "roads", "objects"]);
  expect(map.auxiliary?.map(file => file.key)).toEqual(["atlas", "layers"]);
  const crossing = { ...recipe, drawing: { ...recipe.drawing, target: [10, 4], road: [[2, 9], [2, 4], [10, 4]] } };
  await expect(renderAgentMap(crossing, spec, context)).rejects.toMatchObject({ details: { reason: expect.stringContaining("crosses water") } });
});

function waveFixture() {
  const spec: AssetSpec = { ...base, profile: "character", production: "openbone", form: "clip", size: 32,
    variant: { key: "e-wave", label: "Wave", direction: "E", action: "wave" } };
  const recipe = { type: "agent-rig/1", drawing: { pivot: [16, 26], bones: [{ id: "root", parent: null, at: [16, 26] },
    { id: "arm", parent: "root", at: [19, 17] }], parts: [{ id: "trunk", bone: "root", ops: [rect(10, 10, 11, 15, "#6d5c94")] },
    { id: "limb", bone: "arm", ops: [rect(18, 16, 8, 4, "#cb9235")] }], playback: "loop", frames: [
    { ms: 100, poses: [] }, { ms: 110, poses: [{ bone: "arm", rotate: 30 }] }, { ms: 100, poses: [{ bone: "arm", rotate: 62 }] },
  ] } };
  return { spec, recipe };
}

test("P02 rejects a new rig drawing that contradicts the planned playback", async () => {
  const { spec, recipe } = waveFixture();
  const fixture = spyOn(pi, "runPlanner").mockImplementation(async input => {
    expect(input.schema.safeParse(recipe.drawing).success).toBe(false);
    const value = input.schema.parse({ ...recipe.drawing, playback: "once" });
    return { value, model: { id: "wave", fingerprint: "8".repeat(64) }, draftsReviewed: 0 };
  });
  try {
    spec.variant.playback = "once";
    const planned = await planAgentRig(spec, { dataDir: "", locale: "en", signal: new AbortController().signal });
    expect(renderAgentRig(planned, spec).preview?.playback).toBe("once");
  } finally { fixture.mockRestore(); }
});

test("round-trips the generated native rig and changing a downloaded key changes its pose", () => {
  const { spec, recipe } = waveFixture();
  const result = renderAgentRig(recipe, spec);
  expect(renderAgentRig(recipe, spec, selectMotionStudy(spec)).png).toEqual(result.png);
  expect(() => renderAgentRig(recipe, spec, selectMotionStudy({ ...spec, variant: { ...spec.variant, action: "blink" } }))).toThrow("action-bearing part");
  const doc = deserialize(JSON.stringify(result.metadata));
  expect(validate(doc).filter(issue => issue.level === "error")).toEqual([]);
  expect(doc.images.map(image => image.src.startsWith("data:image/png;base64,"))).toEqual([true, true]);
  const animation = doc.animations[0]!;
  const key = animation.timelines[0]!.keys[1]!;
  const value = () => { const skeleton = new Skeleton(doc); seekAnimation(skeleton, animation, key.time); return skeleton.findBone("arm")!.world.b; };
  const before = value();
  key.value = 45;
  expect(value()).not.toBe(before);
  expect(result.preview?.frames.map(frame => frame.durationMs)).toEqual([100, 110, 100]);
  const sparse = { ...recipe, drawing: { ...recipe.drawing, frames: recipe.drawing.frames.map(({ poses }, i) =>
    i === 1 ? { poses, ms: 250 } : { poses }) } };
  for (const [variant, expected] of [
    [spec.variant, [100, 250, 100]],
    [{ ...spec.variant, frameDurationMs: 140, frameEdit: { index: 2, durationMs: 200 } }, [140, 140, 200]],
  ] as const) {
    const wave = renderAgentRig(sparse, { ...spec, variant });
    expect(wave.preview!.frames.map(frame => frame.durationMs)).toEqual([...expected]);
    expect(wave.riggedMotion!.motion.poses.map(pose => pose.durationMs)).toEqual([...expected]);
    const native = deserialize(JSON.stringify(wave.metadata)).animations[0]!;
    expect(native.timelines[0]!.keys.map(key => key.time)).toEqual([0, expected[0] / 1000,
      (expected[0] + expected[1]) / 1000, expected.reduce((sum, hold) => sum + hold, 0) / 1000]);
  }
});

import { expect, test } from "bun:test";
import { parseRevisionPayload } from "@/contracts/manifest";
import type { AssetSpec } from "@/contracts/asset-plan";
import { readPngInfo } from "@/lib/media/png";
import { PlanBrief } from "@/contracts/asset-plan";
import { createProject } from "../../../catalog/catalog";
import { makeTestStudio } from "../../../testing";
import { drawingIssue, renderArt, renderChest } from "./pixelbolt-art";
import { renderCollection } from "./pixelbolt-collections";
import { lockedEngine, routeEngine } from "../registry";
import { routeEngine as legacyRoute } from "../legacy/legacy-engines.fixture";
import { renderAgentState } from "./agent-states";
import { reviewPixelDraft } from "./pixel-art-review";
import { createAssetPlan, readRun, requestPlanRun } from "../../planning/asset-harness";

const material = {
  type: "material/1", colors: { outline: "#172024", base: "#276975", shadow: "#173752",
    light: "#a7d8a9", accent: "#ffe1a2", secondary: "#746451" },
  scenery: "ridgeline", detail: "bold", seed: 63,
};
const chest = {
  type: "chest/1", width: "wide", lid: "arched", detail: "bands", colors: {
    outline: "#172024", body: "#276975", shade: "#173752", highlight: "#a7d8a9", trim: "#b98035", accent: "#ffe1a2",
  },
};
const base: AssetSpec = { key: "fixture", name: "Fixture", profile: "prop", form: "still", description: "Review fixture",
  size: 32, palette: { policy: "guided", colors: [] }, variant: { key: "default", label: "Fixture" } };
const authoredChest = { type: "agent-states/1", draftsReviewed: 1, drawing: { pivot: { x: 16, y: 26 }, common: [
  { op: "rect", x: 5, y: 17, w: 23, h: 10, color: "#283141" },
  { op: "rect", x: 6, y: 18, w: 21, h: 7, color: "#826c30" },
  { op: "rect", x: 14, y: 18, w: 5, h: 5, color: "#ffab2d" },
], states: [
  { state: "closed", ops: [{ op: "ellipse", x: 5, y: 13, w: 23, h: 7, color: "#67503f" }] },
  { state: "open", ops: [{ op: "ellipse", x: 6, y: 4, w: 21, h: 15, color: "#67503f" }] },
] } };

test("shares a chest body and pivot between visible open and closed states", () => {
  const output = (state: "open" | "closed") => renderChest(chest, { ...base, production: "chest", variant: { ...base.variant, state } });
  const open = output("open");
  const closed = output("closed");
  expect(open.metadata.qa).toMatchObject({ sharedBody: true, differentOpacity: expect.any(Number) });
  expect(open.pivot).toEqual(closed.pivot);
  expect(open.png).not.toEqual(closed.png);
  expect(open.png).toEqual(output("open").png);
});

test("rejects a preset chest recipe and publishes distinct model-authored states", () => {
  const previous = { id: "pixelbolt", version: "pixelbolt/0.23.0+art.2", modelRuns: 1, outputBytes: 8192, reason: "validated_profile_and_size" };
  const spec = { ...base, production: "chest" as const, variant: { ...base.variant, state: "open" as const } };
  expect(routeEngine(spec)?.version).toBe("pixelbolt/0.23.0+agent-art.1");
  expect(lockedEngine(previous, spec)).toBeUndefined();
  expect(() => renderAgentState(chest, spec)).toThrow(drawingIssue("missing_agent_state_geometry").message);
  const open = renderAgentState(authoredChest, spec);
  const closed = renderAgentState(authoredChest, { ...spec, variant: { ...spec.variant, state: "closed" } });
  expect(open.metadata.sharedGeometry).toBe(true);
  expect(open.pivot).toEqual(closed.pivot);
  expect(open.png).not.toEqual(closed.png);
});

test("reviews the actual raster and penalizes pixels clipped by the canvas", () => {
  const size = 16;
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 3; y < 13; y++) for (let x = 4; x < 12; x++) {
    const value = x < 8 ? 40 : 160;
    pixels.set([value, value, value, 255], (y * size + x) * 4);
  }
  const clean = reviewPixelDraft(pixels, size);
  pixels.set([220, 200, 180, 255], 0);
  const clipped = reviewPixelDraft(pixels, size);
  expect(clipped.score).toBeLessThan(clean.score);
  expect(clipped.feedback).toContain("1 border pixels, 1 isolated pixels");
  expect(clipped.feedback).toContain("2=282828");
});

test("checks the anchor against rendered foreground", () => {
  const spec = { ...base, production: "equipment" as const };
  const art = { type: "art/1", ops: [
    { op: "rect", x: 8, y: 6, w: 16, h: 6, color: "#243441" },
    { op: "rect", x: 14, y: 11, w: 4, h: 14, color: "#846d43" },
    { op: "line", x: 8, y: 6, x2: 22, y2: 6, color: "#b5c3cf" },
  ] };
  expect(renderArt({ ...art, anchor: { role: "grip", at: [16, 20] } }, spec).metadata.anchors)
    .toEqual([{ role: "grip", at: [16, 20] }]);
  expect(() => renderArt({ ...art, anchor: { role: "grip", at: [31, 31] } }, spec)).toThrow(drawingIssue("anchor_off_sprite").message);
});

test("validates specialized collections and portable references against real Pixelbolt", () => {
  const specs: AssetSpec[] = [
    { ...base, production: "button", profile: "ui", variant: { ...base.variant, state: "normal" } },
    { ...base, production: "button", profile: "ui", variant: { ...base.variant, state: "hover" } },
    { ...base, production: "button", profile: "ui", variant: { ...base.variant, state: "disabled" } },
    { ...base, production: "glyphs", profile: "ui", glyphs: "0123456789HP" },
    { ...base, production: "autotile", profile: "tile", form: "tile" },
    { ...base, production: "background", profile: "environment" },
    { ...base, production: "water-loop", profile: "environment", form: "clip" },
  ];
  const outputs = specs.map(spec => {
    expect(legacyRoute(spec)?.id).toBe("pixelbolt");
    const output = renderCollection(material, spec);
    expect(readPngInfo(output.png)).toMatchObject({ width: output.width, height: output.height });
    if (output.catalog) {
      const entry = parseRevisionPayload(output.catalog.family, output.catalog.kind, output.catalog.payload);
      if (!entry.success) throw new Error(JSON.stringify(entry.issues));
    }
    expect(renderCollection(material, spec).png).toEqual(output.png);
    return output;
  });
  expect(outputs[0]!.png).not.toEqual(outputs[1]!.png);
  expect(outputs[2]!.png).not.toEqual(outputs[1]!.png);
  expect(outputs[3]?.metadata?.declaredCoverage).toHaveLength(12);
  expect(outputs[3]?.width).toBe(8 * 32);
  expect(outputs[4]?.preview?.frames).toHaveLength(16);
  expect(outputs[5]?.preview?.frames.map(frame => frame.name)).toEqual(["composite", "far", "middle", "near"]);
  expect(outputs[6]?.preview?.frames).toHaveLength(8);
});

test("checks every compatible horizontal and vertical fence join", () => {
  const spec = { ...base, production: "fence" as const, profile: "tile" as const, form: "tile" as const };
  const output = renderCollection(material, spec);
  expect(output.preview?.frames).toHaveLength(16);
  expect(output.metadata?.qa).toEqual({ matchingJoins: 256 });
});

test("routes a fence segment to authored art and requires a transparent repeatable seam", async () => {
  const spec = { ...base, production: "fence" as const, profile: "tile" as const, form: "tile" as const };
  const choice = routeEngine(spec)!;
  const engine = lockedEngine(choice, spec)!;
  const drawing = { type: "art/1", ops: [
    { op: "rect", x: 0, y: 14, w: 32, h: 3, color: "#283141" },
    { op: "rect", x: 13, y: 8, w: 5, h: 16, color: "#826c30" },
    { op: "rect", x: 15, y: 9, w: 1, h: 12, color: "#ffab2d" },
  ] };
  const output = await engine.generate({ drawing, draftsReviewed: 1 }, spec, { workDir: "", signal: new AbortController().signal,
    dependencies: [], readDependency: async () => { throw new Error("unexpected input"); } });
  expect(output.metadata).toMatchObject({ source: "agent-authored-geometry", qa: { repeatX: true, repeatY: false } });
  const cropped = { ...drawing, ops: [{ ...drawing.ops[0], w: 31 }, ...drawing.ops.slice(1)] };
  expect(() => renderArt(cropped, spec)).toThrow(expect.objectContaining({ details: { reason: "tile_edges_do_not_match" } }));
  const disconnected = { ...drawing, ops: [...drawing.ops.slice(1), { op: "pixel", x: 14, y: 10, color: "#283141" }] };
  expect(() => renderArt(disconnected, spec)).toThrow(expect.objectContaining({ details: { reason: "fence_rail_must_reach_opposite_edges" } }));
});

test("reuses a verified chest recipe on a separate confirmation with zero model budget", async () => {
  const studio = makeTestStudio();
  const oldModel = process.env.OPENAI_MODEL;
  const oldEndpoint = process.env.OPENAI_BASE_URL;
  process.env.OPENAI_MODEL = "offline-fixture";
  process.env.OPENAI_BASE_URL = "http://localhost:9";
  try {
    const project = createProject(studio.db, studio.clock, { name: "Chest fixture" });
    const brief = PlanBrief.parse({ prompt: "Open and closed chest", locale: "en", budget: { maxModelRuns: 1 } });
    const { planId, plan } = await createAssetPlan(studio, project.id, brief,
      { summary: "Chest", assets: [{ key: base.key, name: base.name, profile: base.profile, size: base.size,
        description: base.description, production: "chest" }] });
    const run = (key: string, slotIds: string[], modelRuns: number) => requestPlanRun(
      studio, project.id, { planId, digest: plan.digest, slotIds, modelRuns }, key).job.id;
    const first = run("closed", ["fixture:closed"], 1);
    const { attempt } = studio.queue.claim("interrupted-fixture")!;
    studio.queue.ensureParts(attempt, [{ partKey: "fixture:closed" }]);
    studio.queue.updatePart(attempt, "fixture:closed", { remote_state: "completed", processed_json: JSON.stringify({ recipe: authoredChest }) },
      { countSubmission: true });
    studio.clock.advance(31_000);
    expect(await studio.runner().runOnce()).toBe(true);
    const closed = readRun(studio, project.id, first);
    expect(closed.job.state).toBe("succeeded");
    const second = run("open", ["fixture:open"], 0);
    expect(await studio.runner().runOnce()).toBe(true);
    const opened = readRun(studio, project.id, second);
    expect(opened.job).toMatchObject({ state: "succeeded", result: { modelRuns: 0 } });
    expect(opened.events.map(event => event.kind)).toContain("slot.recipe_reused");
    expect(opened.slots[0]?.artifact?.sha256).not.toEqual(closed.slots[0]?.artifact?.sha256);
    expect(opened.slots[0]?.artifact?.metadataFileId).toBeDefined();
  } finally {
    if (oldModel === undefined) delete process.env.OPENAI_MODEL;
    else process.env.OPENAI_MODEL = oldModel;
    if (oldEndpoint === undefined) delete process.env.OPENAI_BASE_URL;
    else process.env.OPENAI_BASE_URL = oldEndpoint;
    studio.cleanup();
  }
});

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { AssetSpec } from "@/contracts/asset-plan";
import { ArtRecipe, compileArtDrawing } from "@/contracts/pixelbolt-recipe";
import { drawingReference, previousReferencePack, referencePack } from "@/agent/pixelbolt-references";
import { curatedReferencePack } from "@/agent/reference-edition";
import { referenceDrawing } from "@/agent/reference-drawing";
import { renderAgentAnimation } from "../animation/agent-animation";
import { createArtDraftReview, renderArt } from "./pixelbolt-art";
import { describeVisibleStrokes } from "./stroke-visibility";

const archive = new URL("../../../../../resources/pixelbolt-art/comparison/2026-12-08/", import.meta.url);
function read(caseId: string, name: string) { return readFileSync(new URL(caseId + "/" + name, archive)); }
function specimen(caseId: string) {
  return { spec: JSON.parse(read(caseId, "result.json").toString()).spec as AssetSpec,
    recipe: JSON.parse(read(caseId, "recipe.json").toString()), png: read(caseId, "asset.png") };
}

test("both official geometry extracts pass the real submission tool on each supported still canvas", () => {
  for (const [id, kind] of [["lantern-true", "prop"], ["retry/shrine-true", "environment"]] as const) {
    const original = specimen(id);
    expect(Buffer.from(renderArt(original.recipe, original.spec).png)).toEqual(original.png);
    for (const size of [16, 32, 64]) {
      const spec = { ...original.spec, size };
      const reference = drawingReference(spec, curatedReferencePack)!;
      const drawing = referenceDrawing(kind, spec)!;
      expect(reference.instruction).toContain(JSON.stringify(drawing));
      expect(createArtDraftReview(spec, true, reference).schema.safeParse(drawing).success).toBe(true);
      expect(drawing.ops.every(o => /^#[0-9a-f]{6}$/i.test(o.color))).toBe(true);
    }
    const monochrome: AssetSpec = { ...original.spec, palette: { policy: "strict", colors: ["#ffffff"] } };
    expect(drawingReference(monochrome, curatedReferencePack)?.instruction).not.toContain("validated geometry study");
  }
});

test("a rejected shrine can be repaired one operation at a time with stable field paths", () => {
  const { spec } = specimen("retry/shrine-true");
  const drawing = referenceDrawing("environment", spec)!;
  const reference = drawingReference(spec, referencePack);
  const session = createArtDraftReview(spec, true, reference);
  const ops = structuredClone(drawing.ops);
  ops[1] = { op: "rect", x: 16, y: 12, w: 16, h: 22, color: "#4a4658" };
  const rejected = session.schema.safeParse({ ops });
  expect(rejected.error?.issues[0]).toMatchObject({ path: ["ops", 1, "h"], params: { drawingReason: "outside_canvas" } });
  expect(rejected.error?.issues[0]?.message).toContain("2px");
  const patch = (operation: typeof ops[number]) => ({ replacements: [{ index: 1, operation }] });
  expect(session.schema.safeParse(patch({ op: "rect", x: 7, y: 5, h: 3, color: "#4a4658" })).error?.issues[0]?.path)
    .toEqual(["replacements", 0, "operation", "w"]);
  const fixed = session.schema.parse(patch(drawing.ops[1]!));
  session.reviewDraft(fixed);
  expect(session.currentDrawing(fixed)?.ops).toEqual(drawing.ops);
  const off = createArtDraftReview(spec, true);
  off.schema.safeParse({ ops });
  expect(off.schema.safeParse(fixed).success).toBe(false);
});

test("saved approved static geometry round-trips through wire operations and keeps the original PNG", () => {
  for (const id of ["retry/lantern-false", "lantern-true", "retry/shrine-true"]) {
    const { spec, recipe, png } = specimen(id);
    const old = ArtRecipe.parse(recipe.drawing);
    const ops = old.ops.map(op => op.op === "polygon" ? { ...op, points: op.points.map(([x, y]) => ({ x, y })) } : op);
    const session = createArtDraftReview(spec, true, drawingReference(spec, referencePack));
    const valid = session.schema.parse({ ops });
    const compiled = compileArtDrawing(session.currentDrawing(valid)!).data!;
    expect(Buffer.from(renderArt({ ...recipe, drawing: compiled }, spec).png)).toEqual(png);
  }
});

test("stroke feedback identifies the topmost covering operation and retaining a reviewed draft is explicit", () => {
  const { spec } = specimen("lantern-true");
  const ops = [
    { op: "rect" as const, x: 4, y: 4, w: 20, h: 20, color: "#806040" },
    { op: "rect" as const, x: 9, y: 9, w: 2, h: 2, color: "#eedc80" },
    { op: "rect" as const, x: 7, y: 7, w: 5, h: 5, color: "#907050" },
  ];
  const session = createArtDraftReview(spec, true, undefined, true);
  expect(describeVisibleStrokes(ops, spec)).toContain("#1 rect #eedc80 9,9,10,10 0/4 top cover #2 (4px)");
  expect(session.schema.safeParse({ keepOriginal: true }).success).toBe(false);
  const first = session.schema.parse({ ops });
  session.reviewDraft(first);
  expect(session.schema.safeParse({ replacements: [{ index: 23, operation: ops[0] }] }).success).toBe(false);
  expect(session.schema.safeParse({ keepOriginal: true, ops }).success).toBe(false);
  expect(session.currentDrawing(session.schema.parse({ keepOriginal: true }))).toEqual(session.currentDrawing(first));
});

test("replays both wing studies and both ripple pairs against the same motion check used by the planner", () => {
  for (const id of ["bird-false", "bird-true", "ripple-false", "ripple-true"]) {
    const { spec, recipe, png } = specimen(id);
    expect(Buffer.from(renderAgentAnimation(recipe, spec).png)).toEqual(png);
    const reference = drawingReference(spec, referencePack)!;
    if (id.startsWith("bird")) {
      expect(reference.instruction).not.toContain("fox.poses.json");
      expect(reference.instruction).toContain("flap");
    }
    if (id === "bird-true") expect(() => renderAgentAnimation(recipe, spec, reference.motion)).toThrow("3px");
    else expect(Buffer.from(renderAgentAnimation(recipe, spec, reference.motion).png)).toEqual(png);
  }
});

test("a tiny blink passes; moving dust while the eye stays still cannot satisfy it", () => {
  const { spec } = specimen("bird-true");
  const blinking: AssetSpec = { ...spec, frameCount: 2, variant: { ...spec.variant, action: "blink" } };
  const rect = { op: "rect", x: 8, y: 8, w: 16, h: 16, color: "#444444" };
  const pixel = { op: "pixel", x: 10, y: 10, color: "#ffffff" };
  const recipe = { type: "agent-animation/1", drawing: { pivot: { x: 16, y: 23 }, parts: [
    { name: "head", ops: [rect] }, { name: "eye", ops: [pixel] },
    { name: "dust", ops: [{ ...pixel, x: 25 }] },
  ], frames: [{ durationMs: 200, changes: [] }, { durationMs: 50, changes: [{ part: "eye", hidden: true }] }] } };
  const motion = drawingReference(blinking, referencePack)!.motion;
  expect(renderAgentAnimation(recipe, blinking, motion).png.length).toBeGreaterThan(0);
  recipe.drawing.frames[1]!.changes[0]!.part = "dust";
  expect(() => renderAgentAnimation(recipe, blinking, motion)).toThrow("visually unchanged");
  expect(renderAgentAnimation(recipe, blinking, drawingReference(blinking, previousReferencePack)?.motion).png.length).toBeGreaterThan(0);
});

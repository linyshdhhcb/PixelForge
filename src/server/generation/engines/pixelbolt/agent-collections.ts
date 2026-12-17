import { z } from "zod";
import { runPlanner } from "@/agent/pi-session";
import type { AssetSpec } from "@/contracts/asset-plan";
import { HexColor } from "@/contracts/common";
import { FontPayload } from "@/contracts/dialogue-audio";
import { ArtOperation, type DrawOp } from "@/contracts/pixelbolt-recipe";
import { DomainFailure } from "@/server/errors";
import { ppaeStrip } from "../ppae/ppae-raster";
import { checkedDrawingOps, addDrawingFieldIssue } from "./drawing-validation";
import { drawingIssue, type ArtContext } from "./pixelbolt-art";
import { renderPixelFrames, type Graphic } from "./pixelbolt";

const Plane = z.array(ArtOperation).min(1).max(24);
const Background = z.strictObject({ far: Plane, middle: Plane, near: Plane });
const Font = z.strictObject({
  color: HexColor,
  glyphs: z.array(z.strictObject({
    character: z.string().min(1).max(2),
    rows: z.array(z.string().regex(/^[.#]{1,14}$/)).min(3).max(14),
  })).min(1).max(48),
});

export function requestedGlyphs(spec: Pick<AssetSpec, "glyphs">) {
  return [...new Set([...(spec.glyphs ?? "")].filter(c => !/\s/u.test(c)))];
}

function pack(spec: AssetSpec, frames: { name: string; ops: DrawOp[] }[], columns: number, minColors: number) {
  const pixels = renderPixelFrames(spec.size, frames, spec.palette);
  const images = pixels.map(data => ({ pixels: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
    pivot: [0, 0] as [number, number], anchors: {} }));
  return { ...ppaeStrip(images, spec.size, frames.map(frame => frame.name), undefined, minColors, columns), images };
}

function background(drawing: z.infer<typeof Background>, spec: AssetSpec): Graphic {
  const planes = (["far", "middle", "near"] as const).map(name => ({
    name, ops: checkedDrawingOps(drawing[name], spec.size, [name]),
  }));
  const { graphic, images, rects } = pack(spec, [
    { name: "composite", ops: planes.flatMap(plane => plane.ops) }, ...planes,
  ], 2, 2);
  // Every plane must contribute visible pixels after the nearer planes are drawn.
  for (let i = 1; i < images.length; i++) {
    if (!images[i]!.pixels.some((value, offset) => offset % 4 === 3 && value &&
        images.slice(i + 1).every(other => !other.pixels[offset]))) {
      throw drawingIssue("empty_or_occluded_layer_" + planes[i - 1]!.name);
    }
  }
  return { ...graphic, preview: { kind: "layers", frames: rects },
    metadata: { source: "agent-authored-geometry", layers: rects.slice(1).map((frame, i) =>
      ({ ...frame, parallax: [0.2 + 0.3 * i, 0.2 + 0.3 * i] })) } };
}

function font(drawing: z.infer<typeof Font>, spec: AssetSpec): Graphic {
  const expected = requestedGlyphs(spec);
  const { glyphs, color } = drawing;
  if (expected.length !== glyphs.length || glyphs.some((g, i) => g.character !== expected[i]))
    throw drawingIssue("submit_each_requested_glyph_once_in_order");
  const height = glyphs[0]!.rows.length;
  const width = Math.max(...glyphs.map(g => g.rows[0]!.length));
  const scale = Math.floor((spec.size - 2) / Math.max(width, height));
  const baseline = 1 + height * scale;
  const frames = glyphs.map(({ rows }, index) => {
    if (rows.length !== height || rows.some(row => row.length !== rows[0]!.length) || !rows.some(row => row.includes("#")))
      throw drawingIssue("nonempty_rectangular_glyphs_with_common_height_required");
    const ops: DrawOp[] = [];
    rows.forEach((row, y) => {
      for (const run of row.matchAll(/#+/g)) ops.push({ op: "rect", x: 1 + run.index * scale, y: 1 + y * scale,
        w: run[0].length * scale, h: scale, color });
    });
    return { name: "glyph-" + index, ops };
  });
  const { graphic, rects } = pack(spec, frames, 8, 1);
  const metrics = { ascent: baseline, descent: spec.size - baseline, baseline, lineHeight: spec.size, spaceAdvance: Math.ceil(spec.size / 3) };
  const records = glyphs.map(({ character, rows }, i) => ({
    codepoint: character.codePointAt(0)!, fileId: "prop", rect: rects[i]!.rect, bearingX: -1, bearingY: -baseline,
    advanceX: rows[0]!.length * scale + 1, origin: "generated",
  }));
  const declaredCoverage = records.map(record => record.codepoint);
  const payload = FontPayload.parse({ nativeGlyphPx: height * scale, metrics, glyphs: records,
    kerning: [], declaredCoverage, missingGlyph: { policy: "report" }, ttf: null,
    license: { name: "Unspecified", provenance: "PixelForge Agent authored glyph grids" } });
  return { ...graphic, metadata: { source: "agent-authored-geometry", metrics, declaredCoverage,
    glyphs: records.map((record, i) => ({ ...record, character: expected[i] })) },
    catalog: { family: "font", kind: "bitmap", payload } };
}

function validate(draw: () => Graphic, ctx: z.RefinementCtx) {
  try { draw(); } catch (error) {
    if (addDrawingFieldIssue(ctx, error)) return;
    if (!(error instanceof DomainFailure)) throw error;
    ctx.addIssue({ code: "custom", message: String(error.details?.reason ?? error.message) });
  }
}

export async function planCollection(spec: AssetSpec, context: ArtContext) {
  if (spec.production === "glyphs") {
    const { value } = await runPlanner({
      ...context, toolName: "submit_glyph_grids", maxOutputTokens: 7000, context: { spec, characters: requestedGlyphs(spec) },
      description: "Draw an original bitmap font atlas, one pixel grid per requested code point.",
      instruction: "Draw each listed character exactly once in the given order. Use # for ink and . for transparent pixels. Use one common height (3–14 rows), a consistent baseline, rectangular rows per character and a single hex ink color. Do not draw spaces.",
      schema: Font.superRefine((draft, ctx) => validate(() => font(draft, spec), ctx)),
    });
    return { type: "agent-glyphs/1", drawing: value };
  }
  const { value } = await runPlanner({
    ...context, toolName: "submit_background_layers", maxOutputTokens: 6000, context: { spec },
    description: "Draw three original pixel-art planes for a parallax scene.",
    instruction: "Draw the requested scene at the specified square size. Submit far, middle and near arrays of operations. Use integer in-bounds pixel coordinates, hex colors, rect/ellipse, line, pixel or polygon with {x,y} points. Paint the distant backdrop first. Leave transparent areas on the other two planes so all three are visible together. Separate depth by value and silhouette.",
    schema: Background.superRefine((draft, ctx) => validate(() => background(draft, spec), ctx)),
  });
  return { type: "agent-background/1", drawing: value };
}

export function renderAgentCollection(input: unknown, spec: AssetSpec): Graphic {
  if (spec.production === "glyphs") {
    const recipe = z.strictObject({ type: z.literal("agent-glyphs/1"), drawing: Font }).safeParse(input);
    if (recipe.success) return font(recipe.data.drawing, spec);
  } else if (spec.production === "background") {
    const recipe = z.strictObject({ type: z.literal("agent-background/1"), drawing: Background }).safeParse(input);
    if (recipe.success) return background(recipe.data.drawing, spec);
  }
  throw drawingIssue("invalid_agent_collection_recipe");
}

import { z } from "zod";
import type { AssetSpec } from "@/contracts/asset-plan";
import { DurationMs, HexColor, Slug } from "@/contracts/common";
import { animationFitsPixelBudget } from "@/lib/media/animation-budget";

const Coordinate = z.int().min(0).max(63);
const Grid = z.strictObject({ x: Coordinate, y: Coordinate, rows: z.array(z.string().min(1).max(128)).min(1).max(64) });
const Layer = z.strictObject({ name: Slug.max(24), grid: Grid });
const Change = z.strictObject({
  layer: z.int().nonnegative().max(7),
  dx: z.int().min(-63).max(63).optional(),
  dy: z.int().min(-63).max(63).optional(),
  hidden: z.boolean().optional(),
  grid: Grid.optional(),
});
const Frame = z.strictObject({ durationMs: DurationMs, beat: z.int().nonnegative().optional(), changes: z.array(Change).max(8) });
const Artwork = z.strictObject({
  colors: z.array(HexColor).min(2).max(16),
  layers: z.array(Layer).min(2).max(8),
  pivot: z.tuple([Coordinate, Coordinate]),
  frames: z.array(Frame).min(1),
});
const SourceRecipe = z.strictObject({
  type: z.literal("aseprite/1"),
  runtimeVersion: z.string().min(1).max(80),
  drawing: Artwork,
});

export type AsepriteDrawing = z.infer<typeof Artwork>;
export type AsepriteRecipe = z.infer<typeof SourceRecipe>;
export const AsepriteRecipe = SourceRecipe;

export function expandGridRows(rows: string[], widthLimit: number) {
  const decoded: string[] = [];
  for (const row of rows) {
    let pixels = "";
    const compact = row.replace(/[ \t]/g, "").toUpperCase();
    if (!/^(?:[1-9][0-9]?[A-P.]|[A-P.])+$/.test(compact)) return null;
    for (const [, length, symbol] of compact.matchAll(/([1-9][0-9]?)?([A-P.])/g)) {
      const count = length ? Number(length) : 1;
      if (pixels.length + count > widthLimit) return null;
      pixels += symbol!.repeat(count);
    }
    decoded.push(pixels);
  }
  const width = Math.max(...decoded.map(row => row.length));
  return decoded.map(row => row.padEnd(width, "."));
}

export function draftSchema(spec: AssetSpec, first?: () => AsepriteDrawing | undefined) {
  const playback = spec.animation?.playback ?? spec.variant.playback ?? "once";
  return z.strictObject({
    drawing: Artwork.optional(),
    layerEdits: z.array(z.strictObject({ layer: z.int().nonnegative().max(7), grid: Grid })).min(1).max(8).optional(),
    keepOriginal: z.literal(true).optional(),
  }).superRefine((draft, ctx) => {
    const issue = (message: string, path: (string | number)[] = []) => ctx.addIssue({ code: "custom", message, path });
    const input = resolveDraft(draft, first?.());
    if (!input) return issue("Supply a complete drawing first. After review, supply either a drawing, layerEdits or keepOriginal.");
    const { colors, layers, pivot, frames } = input;
    if (new Set(colors.map(color => color.toLowerCase())).size !== colors.length) issue("Palette colors must be distinct.", ["drawing", "colors"]);
    if (spec.palette.policy === "strict" && colors.some(color => !spec.palette.colors.some(value => value.toLowerCase() === color.toLowerCase()))) {
      issue("Use only colors from the project's allowed palette.", ["drawing", "colors"]);
    }
    if (new Set(layers.map(layer => layer.name)).size !== layers.length) issue("Layer names must be unique.", ["drawing", "layers"]);
    if (pivot.some(value => value >= spec.size)) issue("The pivot must be on the canvas.", ["drawing", "pivot"]);
    if (!animationFitsPixelBudget(spec.size, spec.size, frames.length) ||
        (spec.form === "still" ? frames.length !== 1 : frames.length < 2) ||
        (spec.frameCount !== undefined && frames.length !== spec.frameCount)) {
      issue("Use the specified frame count or at least two frames for animation, within the pixel budget.", ["drawing", "frames"]);
    }
    const lastColor = "ABCDEFGHIJKLMNOP"[colors.length - 1]!;
    const allowable = new RegExp("^[.A-" + lastColor + "]+$");
    const check = (grid: z.infer<typeof Grid>, dx: number, dy: number, path: (string | number)[]) => {
      const x = grid.x + dx;
      const y = grid.y + dy;
      if (x < 0 || x >= spec.size || y < 0 || y + grid.rows.length > spec.size) {
        return issue(`This grid starts at (${x}, ${y}) and is ${grid.rows.length} rows high on a ${spec.size}px canvas. Move or crop it.`, path);
      }
      const rows = expandGridRows(grid.rows, spec.size);
      if (!rows) return issue(`Use only A–P and dots, with optional counts BEFORE the symbol (3A2.B), expanding to ${spec.size} pixels or fewer per row.`, path);
      if (rows[0]!.length > spec.size - x) {
        return issue(`Grid is ${rows[0]!.length} pixels wide but has only ${spec.size - x} pixels available from x=${x}. Crop it or move it left.`, path);
      }
      if (rows.some(row => !allowable.test(row))) return issue(`Your ${colors.length} colors allow only A through ${lastColor} and dots.`, path);
      if (rows.every(row => /^\.+$/.test(row))) issue("Draw at least one colored pixel on this layer.", path);
    };
    layers.forEach(({ grid }, index) => check(grid, 0, 0, ["drawing", "layers", index, "grid"]));
    const beats = spec.animation?.beats ?? [];
    let nextBeat = 0;
    let visibleFrames = 0;
    frames.forEach((frame, index) => {
      if (frame.beat !== undefined && (frame.beat !== nextBeat || !beats[nextBeat++])) {
        issue("Mark each requested beat once in order.", ["drawing", "frames", index, "beat"]);
      }
      const seen = new Set<number>();
      let hidden = 0;
      frame.changes.forEach((change, c) => {
        const location = ["drawing", "frames", index, "changes", c];
        const target = layers[change.layer];
        if (!target || seen.has(change.layer)) return issue("Use each valid layer index at most once per frame.", location);
        seen.add(change.layer);
        if (change.hidden) hidden++;
        else check(change.grid ?? target.grid, change.dx ?? 0, change.dy ?? 0, location);
      });
      if (hidden < layers.length) visibleFrames++;
    });
    if (nextBeat !== beats.length) issue("Include all requested motion beats.", ["drawing", "frames"]);
    if (spec.form === "clip" && (visibleFrames < 2 || (playback === "loop" && visibleFrames !== frames.length))) {
      issue("Give the animation enough visible frames and keep every loop frame visible.", ["drawing", "frames"]);
    }
  });
}

export function resolveDraft(draft: { drawing?: AsepriteDrawing; layerEdits?: { layer: number; grid: z.infer<typeof Grid> }[];
  keepOriginal?: true }, first?: AsepriteDrawing): AsepriteDrawing | undefined {
  if ([draft.drawing, draft.layerEdits, draft.keepOriginal].filter(Boolean).length !== 1) return;
  if (draft.drawing) return draft.drawing;
  if (draft.keepOriginal) return first;
  if (!first || !draft.layerEdits) return;
  const edits = new Map(draft.layerEdits.map(({ layer, grid }) => [layer, grid]));
  if (edits.size !== draft.layerEdits.length || [...edits.keys()].some(layer => !first.layers[layer])) return;
  return { ...first, layers: first.layers.map((layer, i) => ({ ...layer, grid: edits.get(i) ?? layer.grid })) };
}

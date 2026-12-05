import { z } from "zod";
import { HexColor } from "./common";

const Coordinate = z.number().int().min(0).max(63);
const Extent = z.number().int().min(1).max(64);
const Point = z.tuple([Coordinate, Coordinate]);
const Rect = { x: Coordinate, y: Coordinate, w: Extent, h: Extent, color: HexColor };

export const DrawOp = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("rect"), ...Rect }),
  z.strictObject({ op: z.literal("ellipse"), ...Rect }),
  z.strictObject({ op: z.literal("polygon"), points: z.array(Point).min(3).max(12), color: HexColor }),
  z.strictObject({ op: z.literal("line"), x: Coordinate, y: Coordinate, x2: Coordinate, y2: Coordinate, color: HexColor }),
  z.strictObject({ op: z.literal("pixel"), x: Coordinate, y: Coordinate, color: HexColor }),
]);
export type DrawOp = z.infer<typeof DrawOp>;

export const ArtRecipe = z.strictObject({
  type: z.literal("art/1"),
  ops: z.array(DrawOp).min(3).max(40),
  anchor: z.strictObject({ role: z.enum(["grip", "mount"]), at: Point }).optional(),
});
export type ArtRecipe = z.infer<typeof ArtRecipe>;

const WirePoint = z.strictObject({ x: Coordinate, y: Coordinate });
export const ArtOperation = z.strictObject({
  op: z.enum(["rect", "ellipse", "polygon", "line", "pixel"]),
  color: HexColor,
  x: Coordinate.optional(), y: Coordinate.optional(), w: Extent.optional(), h: Extent.optional(),
  x2: Coordinate.optional(), y2: Coordinate.optional(), points: z.array(WirePoint).min(3).max(12).optional(),
});
export const ArtDrawingRequest = z.strictObject({
  ops: z.array(ArtOperation).min(3).max(24),
  anchor: z.strictObject({ role: z.enum(["grip", "mount"]), x: Coordinate, y: Coordinate }).optional(),
});
export type ArtDrawingRequest = z.infer<typeof ArtDrawingRequest>;

export function compileArtOps(operations: z.infer<typeof ArtOperation>[]) {
  return z.array(DrawOp).safeParse(operations.map(({ op, color, x, y, w, h, x2, y2, points }) => {
    if (op === "polygon") return { op, color, points: points?.map(({ x, y }) => [x, y]) };
    if (op === "line") return { op, color, x, y, x2, y2 };
    if (op === "pixel") return { op, color, x, y };
    return { op, color, x, y, w, h };
  }));
}

export function compileArtDrawing(drawing: ArtDrawingRequest) {
  return ArtRecipe.safeParse({ type: "art/1", ops: compileArtOps(drawing.ops).data,
    anchor: drawing.anchor && { role: drawing.anchor.role, at: [drawing.anchor.x, drawing.anchor.y] } });
}

export const ChestRecipe = z.strictObject({
  type: z.literal("chest/1"),
  width: z.enum(["narrow", "wide"]),
  lid: z.enum(["arched", "flat"]),
  detail: z.enum(["bands", "rivets", "gem"]),
  colors: z.strictObject({ outline: HexColor, body: HexColor, shade: HexColor, highlight: HexColor, trim: HexColor, accent: HexColor }),
});
export type ChestRecipe = z.infer<typeof ChestRecipe>;

export const MaterialRecipe = z.strictObject({
  type: z.literal("material/1"),
  colors: z.strictObject({ outline: HexColor, base: HexColor, shadow: HexColor, light: HexColor, accent: HexColor, secondary: HexColor }),
  scenery: z.enum(["ridgeline", "canopy", "ruins"]),
  detail: z.enum(["subtle", "bold"]),
  seed: z.number().int().min(0).max(65535),
});
export type MaterialRecipe = z.infer<typeof MaterialRecipe>;

export function drawingFits({ ops, anchor }: Pick<ArtRecipe, "ops" | "anchor">, size: number) {
  const inside = (value: number) => value >= 0 && value < size;
  return (!anchor || anchor.at.every(inside)) && ops.every(op => {
    if (op.op === "polygon") return op.points.every(point => point.every(inside));
    if (!inside(op.x) || !inside(op.y)) return false;
    if (op.op === "rect" || op.op === "ellipse") return op.x + op.w <= size && op.y + op.h <= size;
    return op.op !== "line" || (inside(op.x2) && inside(op.y2));
  });
}

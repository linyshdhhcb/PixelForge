import { DomainFailure } from "@/server/errors";
import { z } from "zod";
import { ArtOperation, compileArtOps, type DrawOp } from "@/contracts/pixelbolt-recipe";

type FieldPath = (string | number)[];
export class DrawingFieldError extends DomainFailure {
  constructor(readonly path: FieldPath, readonly reason: string, message: string, readonly location?: { frameIndex?: number; operationIndex?: number }) {
    super("validation_failed", message, { reason, path });
  }
}

// Coordinates here are zero-based, as they are in the model's tool arguments.
export function checkCanvas(ops: DrawOp[], size: number, path: FieldPath) {
  function bound(value: number, limit: number, at: FieldPath) {
    if (value >= 0 && value <= limit) return;
    const excess = value < 0 ? -value : value - limit;
    throw new DrawingFieldError(at, "outside_canvas",
      `Outside ${size}×${size} canvas by ${excess}px (value ${value}, allowed 0–${limit}). Correct this operation.`);
  }
  ops.forEach((op, i) => {
    const at = [...path, i];
    if (op.op === "polygon") {
      op.points.forEach(([x, y], j) => {
        bound(x, size - 1, [...at, "points", j, "x"]);
        bound(y, size - 1, [...at, "points", j, "y"]);
      });
      return;
    }
    bound(op.x, size - 1, [...at, "x"]);
    bound(op.y, size - 1, [...at, "y"]);
    if (op.op === "line") {
      bound(op.x2, size - 1, [...at, "x2"]);
      bound(op.y2, size - 1, [...at, "y2"]);
    } else if (op.op !== "pixel") {
      bound(op.w, size - op.x, [...at, "w"]);
      bound(op.h, size - op.y, [...at, "h"]);
    }
  });
}

export function checkedDrawingOps(ops: z.infer<typeof ArtOperation>[], size: number | undefined, path: FieldPath) {
  const parsed = compileArtOps(ops);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    throw new DrawingFieldError([...path, ...issue.path.map(p => typeof p === "number" ? p : String(p))],
      "invalid_operation", issue.message);
  }
  if (size !== undefined) checkCanvas(parsed.data, size, path);
  return parsed.data;
}

export function addDrawingFieldIssue(ctx: z.RefinementCtx, error: unknown) {
  if (error instanceof DomainFailure && error.details?.reason === "loop_seam_jump") {
    ctx.addIssue({ code: "custom", message: error.message, params: { drawingReason: "loop_seam_jump" } });
    return true;
  }
  if (!(error instanceof DrawingFieldError)) return false;
  ctx.addIssue({ code: "custom", path: error.path, message: error.message, params: { drawingReason: error.reason, ...error.location } });
  return true;
}

function rgbDistance(a: string, b: string) {
  return [1, 3, 5].reduce((sum, start) =>
    sum + (Number.parseInt(a.slice(start, start + 2), 16) - Number.parseInt(b.slice(start, start + 2), 16)) ** 2, 0);
}

export function paletteColor(color: string, palette: { policy: "strict" | "guided"; colors: string[] }) {
  if (palette.policy !== "strict" || !palette.colors.length) return color;
  return palette.colors.reduce((best, candidate) => rgbDistance(candidate, color) < rgbDistance(best, color) ? candidate : best);
}

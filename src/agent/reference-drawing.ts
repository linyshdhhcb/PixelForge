import type { AssetSpec } from "@/contracts/asset-plan";
import { DomainFailure } from "@/server/errors";
import { renderDrawing } from "@/server/generation/engines/pixelbolt/pixelbolt-art";
import { ArtDrawingRequest, compileArtDrawing } from "@/contracts/pixelbolt-recipe";
import { checkedDrawingOps, paletteColor } from "@/server/generation/engines/pixelbolt/drawing-validation";
import coin from "../../resources/pixelbolt-art/upstream/examples/coin.json";
import shrine from "../../resources/pixelbolt-art/upstream/examples/shrine.json";
import cards from "../../resources/pixelbolt-art/cards.json";

// These two studies use the geometry submission tool. Other source formats supply prose only.
export function referenceDrawing(kind: "prop" | "environment", spec: AssetSpec) {
  const source = kind === "prop" ? coin : shrine;
  const ops: { op: string; color: string; x: number; y: number; w?: number; h?: number; x2?: number; y2?: number }[] = kind === "prop" ? cards.prop.excerpt.ops : cards.environment.excerpt["stone layer"];
  const palette: Record<string, string> = source.palette;
  const size = Math.min(64, spec.size);
  const scale = size / Math.max(source.width, source.height);
  const offsetX = Math.floor((size - source.width * scale) / 2);
  const offsetY = Math.floor((size - source.height * scale) / 2);
  const coordinate = (v: number, offset: number) => Math.min(size - 1, Math.round(v * scale) + offset);
  const wire = ops.map(op => {
    const x = coordinate(op.x, offsetX), y = coordinate(op.y, offsetY);
    const hex = palette[op.color];
    if (!hex) throw new Error("Unknown reference palette key: " + op.color);
    const common = { op: op.op, color: paletteColor(hex, spec.palette), x, y };
    if (op.op === "line" && op.x2 !== undefined && op.y2 !== undefined)
      return { ...common, x2: coordinate(op.x2, offsetX), y2: coordinate(op.y2, offsetY) };
    if (op.w !== undefined && op.h !== undefined)
      return { ...common, w: Math.max(1, Math.round((op.x + op.w) * scale) + offsetX - x),
        h: Math.max(1, Math.round((op.y + op.h) * scale) + offsetY - y) };
    return common;
  });
  const drawing = ArtDrawingRequest.parse({ ops: wire });
  checkedDrawingOps(drawing.ops, size, ["ops"]);
  const recipe = compileArtDrawing(drawing);
  if (!recipe.success) throw recipe.error;
  try {
    renderDrawing(recipe.data, spec, true);
    return drawing;
  } catch (error) {
    // For example a grip anchor, strict palette or seam contract can disqualify a generic study.
    if (!(error instanceof DomainFailure)) throw error;
    return undefined;
  }
}

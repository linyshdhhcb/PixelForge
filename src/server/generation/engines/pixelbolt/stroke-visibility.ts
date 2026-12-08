import type { DrawOp } from "@/contracts/pixelbolt-recipe";
import type { AssetSpec } from "@/contracts/asset-plan";
import { renderPixelFrames } from "./pixelbolt";

// Measure each stroke with the same rasterizer and layer order as the final PNG.
export function describeVisibleStrokes(ops: DrawOp[], spec: AssetSpec) {
  const { size } = spec;
  const masks = renderPixelFrames(size, ops.map((op, i) => ({ name: "stroke-" + i, ops: [op] })), spec.palette);
  const top = new Int16Array(size * size).fill(-1);
  const rows: string[] = [];
  for (let i = masks.length - 1; i >= 0; i--) {
    const mask = masks[i]!;
    let total = 0, visible = 0, left = size, right = -1, upper = size, lower = -1;
    const covers = new Map<number, number>();
    for (let p = 0; p < top.length; p++) {
      if (!mask[p * 4 + 3]) continue;
      total++;
      left = Math.min(left, p % size); right = Math.max(right, p % size);
      upper = Math.min(upper, Math.floor(p / size)); lower = Math.max(lower, Math.floor(p / size));
      const owner = top[p]!;
      if (owner < 0) { top[p] = i; visible++; }
      else covers.set(owner, (covers.get(owner) ?? 0) + 1);
    }
    const cover = [...covers].sort((a, b) => b[1] - a[1])[0];
    rows[i] = `#${i} ${ops[i]!.op} ${ops[i]!.color} ${total ? [left, upper, right, lower].join(",") : "empty"} ${visible}/${total}` +
      (cover ? ` top cover #${cover[0]} (${cover[1]}px)` : "");
  }
  return "Stroke index, authored color, bounds x1,y1,x2,y2, visible/painted pixels. Occlusion can be intentional.\n" + rows.join("\n");
}

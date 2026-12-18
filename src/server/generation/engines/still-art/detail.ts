import { z } from "zod";
import { Slug } from "@/contracts/common";
import type { GeometryDrawing, GeometryShape } from "../aseprite/geometry-recipe";

// A compact, local pixel grid authored by the model. Runs are rendered by the
// existing backends on the original part, never composited onto a final PNG.
const tones = { i: "ink", s: "shadow", b: "base", l: "light", a: "accent" } as const;
const grid = z.strictObject({
  part: Slug.max(24),
  x: z.int().min(0).max(63),
  y: z.int().min(0).max(63),
  rows: z
    .array(z.string().regex(/^[.isbla]{1,24}$/))
    .min(1)
    .max(24),
});
export const Detail = z.strictObject({
  relation: z.enum(["moving", "coating", "opening", "integral"]),
  marks: z.array(grid).max(8).optional(),
});
export type Detail = z.infer<typeof Detail>;
export function expandDetails(
  drawing: GeometryDrawing,
  detail: Detail | undefined,
  size: number,
  report?: (message: string, path: (string | number)[]) => void,
): GeometryDrawing {
  if (!detail?.marks?.length) return drawing;
  const next = structuredClone(drawing);
  const fail = (msg: string, ...keys: (string | number)[]) => {
    if (report) report(msg, ["detail", "marks", ...keys]);
    else throw Error("invalid_pixel_detail");
    return drawing;
  };
  let total = 0;
  for (const [i, mark] of detail.marks.entries()) {
    const part = next.parts.find((p) => p.name === mark.part);
    if (!part) return fail("Use the exact name of a painted part.", i, "part");
    const mat = next.materials.find((m) => m.name === part.material);
    if (!mat) return fail("The target part must have a material.", i, "part");
    let painted = false;
    for (const [j, row] of mark.rows.entries()) {
      if (mark.x + row.length > size || mark.y + j >= size)
        return fail("Move this grid inside the original canvas.", i, "rows", j);
      for (let x = 0; x < row.length;) {
        const ch = row[x]!;
        let end = x + 1;
        while (row[end] === ch) end++;
        if (ch !== ".") {
          const tone = tones[ch as keyof typeof tones];
          if (!tone || !mat[tone])
            return fail("Define the " + tone + " tone on " + mat.name + " or change this row.", i, "rows", j);
          const pos = { x: mark.x + x, y: mark.y + j, tone };
          const shape: GeometryShape =
            end - x === 1 ? { op: "pixel", ...pos } : { op: "rect", ...pos, w: end - x, h: 1 };
          if (++total > 320 || part.shapes.length >= 192)
            return fail("Simplify isolated pixels or use larger base shapes under this detail.", i, "rows", j);
          part.shapes.push(shape);
          painted = true;
        }
        x = end;
      }
    }
    if (!painted) return fail("Omit an empty grid.", i, "rows");
  }
  return next;
}

// Count 8-connected components so a one-pixel diagonal is continuous.
// Evaluate occlusion per original component. Several separate patches on one
// surface are not, by themselves, evidence of a split.
function components(mask: Uint8Array, n: number) {
  const seen = new Uint8Array(mask.length);
  const parts: number[][] = [];
  for (let start = 0; start < mask.length; start++) {
    if (seen[start] || !mask[start]) continue;
    const queue = [start];
    seen[start] = 1;
    for (let j = 0; j < queue.length; j++) {
      const p = queue[j]!,
        x = p % n;
      for (let y = -1; y <= 1; y++)
        for (let dx = -1; dx <= 1; dx++) {
          const v = p + y * n + dx;
          if (x + dx >= 0 && x + dx < n && mask[v] && !seen[v]) {
            seen[v] = 1;
            queue.push(v);
          }
        }
    }
    parts.push(queue);
  }
  return parts;
}
export function featureMetrics(planes: Uint8Array[], names: string[], at: number, n: number) {
  const cover = new Uint32Array(names.length);
  const full = new Uint8Array(n * n),
    visible = new Uint8Array(n * n);
  let painted = 0,
    shown = 0,
    supported = 0;
  for (let k = 0; k < n * n; k++) {
    const a = k * 4 + 3;
    if (!planes[at]![a]) continue;
    full[k] = 1;
    painted++;
    let top = planes.length - 1;
    while (top > at && !planes[top]![a]) top--;
    if (top !== at) {
      cover[top] = cover[top]! + 1;
      continue;
    }
    visible[k] = 1;
    shown++;
    for (let l = 0; l < at; l++)
      if (planes[l]![a]) {
        supported++;
        break;
      }
  }
  const original = components(full, n);
  const remaining = components(visible, n);
  const owners = new Int32Array(n * n);
  original.forEach((list, i) => {
    for (const k of list) owners[k] = i;
  });
  const split = remaining.length - new Set(remaining.map((group) => owners[group[0]!])).size;
  const largestCover = Math.max(...cover);
  return {
    part: names[at]!,
    painted,
    shown,
    occluded: painted - shown,
    occluder: largestCover ? names[cover.indexOf(largestCover)] : null,
    largestCover,
    split,
    fragments: remaining.length,
    largestVisible: Math.max(0, ...remaining.map((g) => g.length)),
    supported,
  };
}
export type Metrics = ReturnType<typeof featureMetrics>;
export function focusFeedback(m: Metrics, relation: Detail["relation"]) {
  const hints: string[] = [];
  if (relation === "moving" && m.occluder && (m.largestCover * 6 > m.painted || m.split)) {
    hints.push(
      "Part " +
        m.occluder +
        " masks " +
        m.largestCover +
        " of " +
        m.painted +
        " pixels of " +
        m.part +
        ". Keep it a subordinate fitting. Reduce its outer span and bright area, preserve alignment and a long unobstructed functional contour.",
    );
  }
  if (relation === "coating" && m.supported * 10 < m.shown * 9)
    hints.push(
      "Surface detail overhangs its support. Pull its mass back onto the substrate and retain short irregular edges.",
    );
  if (m.split && relation !== "opening")
    hints.push(
      "Overlap cuts " +
        m.part +
        " into " +
        m.fragments +
        " visible fragments. Verify continuity and functional silhouette at 1x.",
    );
  return hints;
}
export function worsensFocus(before: Metrics, after: Metrics, relation: Detail["relation"]) {
  if (before.part !== after.part) return true;
  if (relation === "moving")
    return (
      after.split > before.split ||
      (after.occluded * before.painted > before.occluded * after.painted && after.shown < before.shown)
    );
  if (relation === "coating")
    return after.supported * 10 < after.shown * 9 && after.supported * before.shown < before.supported * after.shown;
  return false;
}

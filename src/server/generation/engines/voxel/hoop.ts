import type { VoxelRecipe } from "@/contracts/voxel";

type Side = "loopLeft" | "loopRight" | "loopTop";
type Ops = Exclude<VoxelRecipe["parts"][number]["ops"][number], { op: "views" }>[];
type Fit = { start: number; end: number; anchor: number; depth: number; z: number; reach: number };

/** Fit an XY ring against the projected silhouette. No part of the original model is cut or painted. */
export function hoop(side: Side, min: number[], max: number[], c: number, width: number | undefined,
  data: Uint8Array, grid: number): { ops: Ops; min: number[]; max: number[] } {
  if ((grid !== 32 && grid !== 48) || !(data instanceof Uint8Array) || data.length !== grid ** 3
    || !["loopLeft", "loopRight", "loopTop"].includes(side) || !Number.isInteger(c) || c < 1 || c > 12
    || (width !== undefined && (!Number.isInteger(width) || width < 1 || width > 48))
    || !Array.isArray(min) || !Array.isArray(max) || min.length !== 3 || max.length !== 3
    || [0, 1, 2].some(i => !Number.isInteger(min[i]) || !Number.isInteger(max[i])
      || min[i]! < 0 || max[i]! >= grid || max[i]! < min[i]!)) {
    throw Error("Use ordered in-grid loop corners, a palette color and a positive integer wall width.");
  }
  // u runs along the support and v points away from it, mirrored for the left side.
  const top = side === "loopTop", left = side === "loopLeft";
  const uAxis = top ? 0 : 1, vAxis = top ? 1 : 0;
  const from = min[uAxis]!, to = max[uAxis]!, wanted = max[vAxis]! - min[vAxis]! + 1;
  const midZ = (min[2]! + max[2]!) / 2;
  const support: { depth: number; z: number; u: number }[] = [];
  for (let u = from; u <= to; u++) {
    for (let depth = grid - 1; depth >= 0; depth--) {
      const v = left ? grid - 1 - depth : depth;
      const at = top ? u + v * grid : v + u * grid;
      let z = -1;
      for (let k = 0; k < grid; k++) {
        if (data[at + k * grid * grid] && (z < 0 || Math.abs(k - midZ) < Math.abs(z - midZ))) z = k;
      }
      if (z < 0) continue;
      support.push({ depth, z, u });
      break;
    }
  }
  if (!support.length) throw Error("Build a supporting body first. Overlap its height for side loops or its X span for a top loop.");

  // An outlying detail may block just one end. Prefer the largest clear rectangle.
  let best: Fit | undefined;
  let score = -Infinity;
  for (let start = from; start <= to; start++) {
    for (let end = to; end >= start + (top ? 4 : 5); end--) {
      let hit: typeof support[number] | undefined;
      for (const p of support) {
        if (p.u < start || p.u > end) continue;
        if (!hit || p.depth > hit.depth || (p.depth === hit.depth &&
          Math.abs(2 * p.u - start - end) < Math.abs(2 * hit.u - start - end))) hit = p;
      }
      if (!hit) continue;
      const reach = Math.min(wanted, grid - 1 - hit.depth);
      if (reach < (top ? 6 : 5)) continue;
      const value = reach * (end - start + 1) - Math.abs(start + end - from - to) / grid;
      if (value <= score) continue;
      score = value;
      best = { start, end, reach, anchor: hit.u, depth: hit.depth, z: hit.z };
    }
  }
  if (!best) throw Error("Leave at least 5 cells wide and 6 tall outside the silhouette. Shrink the body or move the loop.");
  const { start, end, anchor, depth, reach, z } = best;
  const span = end - start + 1;
  const wall = Math.min(width ?? 1, Math.floor((span - (top ? 3 : 4)) / 2), Math.floor((reach - (top ? 4 : 3)) / 2));
  const z0 = Math.max(0, Math.min(grid - 2, z, Math.round(midZ - 0.5) < z ? z - 1 : z));
  const near = left ? grid - 1 - depth - reach : depth + 1;
  const point = (u: number, v: number, k: number) => top ? [u, v, k] : [v, u, k];
  const ops: Ops = [];
  const radius = Math.min(4, Math.floor((span - 2) / 2), Math.floor((reach - 2) / 2));
  const inner = top ? 0 : Math.min(radius, anchor - start, end - anchor);
  const inset = (v: number) => Math.max(0, inner - v, radius - (reach - 1 - v));
  function row(a: number, b: number, first: number, last: number) {
    const v0 = left ? near + reach - 1 - last : near + first;
    const v1 = left ? near + reach - 1 - first : near + last;
    ops.push({ op: "box", min: point(a, v0, z0), max: point(b, v1, z0 + 1), c });
  }
  for (let i = 0; i < reach; i++) {
    const offset = inset(i);
    // Add a cell at each bend so even a one-cell rim is face-connected.
    const edge = (v: number) => Math.max(inset(v) + wall, inset(v - 1) + 1, inset(v + 1) + 1);
    const full = (v: number) => v < wall || v >= reach - wall;
    let last = i;
    while (last + 1 < reach && inset(last + 1) === offset && full(last + 1) === full(i)
      && (full(i) || edge(last + 1) === edge(i))) last++;
    if (full(i)) row(start + offset, end - offset, i, last);
    else {
      row(start + offset, start + edge(i) - 1, i, last);
      row(end - edge(i) + 1, end - offset, i, last);
    }
    i = last;
  }
  return { ops, min: point(start, near, z0), max: point(end, near + reach - 1, z0 + 1) };
}

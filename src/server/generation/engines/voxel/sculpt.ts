import type { VoxelRecipe } from "@/contracts/voxel";

type Ops = Exclude<VoxelRecipe["parts"][number]["ops"][number], { op: "views" }>[];
type Box = Extract<Ops[number], { op: "box" }>;

function invalid(): never {
  throw new Error("Invalid voxel shape");
}

function point(p: number[], grid: number) {
  if (!Array.isArray(p) || p.length !== 3) invalid();
  for (let i = 0; i < 3; i++) {
    if (!Number.isInteger(p[i]) || p[i]! < 0 || p[i]! >= grid) invalid();
  }
  return [p[0]!, p[1]!, p[2]!];
}

function beam(start: number[], end: number[], c: number, width: number, grid: number): Box[] {
  // Fix the traversal order even for ties, so swapping endpoints gives the same cells.
  const first = start.findIndex((v, i) => v !== end[i]);
  if (first >= 0 && start[first]! > end[first]!) [start, end] = [end, start];
  const delta = end.map((v, i) => v - start[i]!);
  const steps = Math.max(...delta.map(Math.abs));
  const low = Math.floor((width - 1) / 2), high = Math.floor(width / 2);
  const result: Box[] = [];
  function stamp(center: number[]) {
    const min = center.map(v => Math.max(0, v - low));
    const max = center.map(v => Math.min(grid - 1, v + high));
    const prev = result.at(-1);
    // Merge only collinear stamps. Never fill a diagonal's entire bounding box.
    if (prev && min.filter((v, i) => v !== prev.min[i] || max[i] !== prev.max[i]).length <= 1) {
      prev.min = min.map((v, i) => Math.min(v, prev.min[i]!));
      prev.max = max.map((v, i) => Math.max(v, prev.max[i]!));
    } else {
      result.push({ op: "box", min, max, c });
    }
  }
  const cursor = [...start];
  stamp(cursor);
  for (let step = 1; step <= steps; step++) {
    for (let i = 0; i < 3; i++) {
      const v = start[i]! + Math.round(delta[i]! * step / steps);
      if (cursor[i] === v) continue;
      cursor[i] = v;
      // A single-cell brush has to bridge corner contacts one axis at a time.
      if (width === 1) stamp(cursor);
    }
    if (width > 1) stamp(cursor);
  }
  return result;
}

/** Lower one bounded authoring command to ordinary v1 operations. All bounds are inclusive. */
export function sculpt(shape: string, min: number[], max: number[], c: number, arg: number | undefined, grid: number): Ops {
  if (grid !== 32 && grid !== 48) invalid();
  const lo = point(min, grid), hi = point(max, grid);
  if (arg !== undefined && (!Number.isInteger(arg) || arg < 1 || arg > grid)) invalid();
  if (shape === "cut" ? c !== 0 : !Number.isInteger(c) || c < 1 || c > 12) invalid();
  if (shape === "beam") return beam(lo, hi, c, arg ?? 3, grid);
  const size = hi.map((v, i) => v - lo[i]! + 1);
  if (size.some(n => n <= 0)) invalid();
  if (shape === "frameX" || shape === "frameY" || shape === "frameZ") {
    const axis = shape === "frameX" ? 0 : shape === "frameY" ? 1 : 2;
    const wall = arg ?? 2;
    if (size.some((n, i) => i !== axis && n <= 2 * wall)) invalid();
    return [
      { op: "box", min: lo, max: hi, c },
      { op: "erase", min: lo.map((v, i) => i === axis ? v : v + wall),
        max: hi.map((v, i) => i === axis ? v : v - wall) },
    ];
  }
  if (arg !== undefined && shape !== "taper") invalid();
  if (shape === "box") return [{ op: "box", min: lo, max: hi, c }];
  if (shape === "ball") return [{ op: "ellipsoid", min: lo, max: hi, c }];
  if (shape === "cut") return [{ op: "erase", min: lo, max: hi }];
  if (shape !== "taper" && shape !== "gable" && shape !== "arch") invalid();

  const height = size[1]!;
  const layers = shape === "taper" ? arg ?? Math.min(4, height) : height;
  if (layers > height) invalid();
  const result: Box[] = [];
  for (let i = 0; i < layers; i++) {
    const t = i === 0 ? 0 : (i + 0.5) / height;
    const shrink = shape === "arch" ? 1 - Math.sqrt(1 - t * t)
      : shape === "gable" ? i / Math.max(1, height - 1) : i / layers;
    const inset = (n: number) => Math.min(Math.floor((n - 1) / 2), Math.round(n * shrink / 2));
    const dx = shape === "taper" ? inset(size[0]!) : 0;
    const dz = inset(size[2]!);
    const y0 = lo[1]! + Math.floor(i * height / layers);
    const y1 = lo[1]! + Math.floor((i + 1) * height / layers) - 1;
    const prev = result.at(-1);
    if (prev && prev.min[0] === lo[0]! + dx && prev.min[2] === lo[2]! + dz) {
      prev.max[1] = y1;
    } else {
      result.push({ op: "box", c, min: [lo[0]! + dx, y0, lo[2]! + dz], max: [hi[0]! - dx, y1, hi[2]! - dz] });
    }
  }
  return result;
}

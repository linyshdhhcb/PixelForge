import type { VoxelRecipe } from "@/contracts/voxel";

type Ops = VoxelRecipe["parts"][number]["ops"];
const MAX_CELLS = 12;

/** Opt-in, deterministic face-connected joins. The caller still verifies the final recipe. */
export function weld(data: Uint8Array, grid: number, maxGap: number): Ops {
  if ((grid !== 32 && grid !== 48) || !(data instanceof Uint8Array) || data.length !== grid ** 3
    || !Number.isInteger(maxGap) || maxGap < 0 || maxGap > 2 || data.some(c => c > 12)) {
    throw new Error("Invalid voxel weld");
  }
  if (!maxGap) return [];
  const cells = new Uint8Array(data);
  const stride = grid * grid;
  const ops: Ops = [];
  const parent = new Int32Array(cells.length).fill(-1);
  let components = 0;
  function root(i: number) {
    while (parent[i]! >= 0) i = parent[i]!;
    return i;
  }
  function join(a: number, b: number) {
    let x = root(a), y = root(b);
    if (x === y) return;
    // Negative root values store component sizes. Attach smaller trees to larger ones.
    if (parent[x]! > parent[y]!) [x, y] = [y, x];
    parent[x] = parent[x]! + parent[y]!;
    parent[y] = x;
    components--;
  }
  const neighbors: number[] = [];
  function adjacent(i: number) {
    const x = i % grid, y = Math.floor(i / grid) % grid;
    neighbors.length = 0;
    if (x > 0) neighbors.push(i - 1);
    if (x + 1 < grid) neighbors.push(i + 1);
    if (y > 0) neighbors.push(i - grid);
    if (y + 1 < grid) neighbors.push(i + grid);
    if (i >= stride) neighbors.push(i - stride);
    if (i + stride < cells.length) neighbors.push(i + stride);
    return neighbors;
  }
  for (let i = 0; i < cells.length; i++) {
    if (!cells[i]) continue;
    components++;
    for (const j of adjacent(i)) if (j < i && cells[j]) join(i, j);
  }
  function fill(i: number, c: number) {
    const min = [i % grid, Math.floor(i / grid) % grid, Math.floor(i / stride)];
    ops.push({ op: "box", min, max: [...min], c });
    cells[i] = c;
    components++;
    for (const j of adjacent(i)) if (cells[j]) join(i, j);
  }

  // A one-cell path touches two components. Otherwise each boundary cell has a
  // unique adjacent component, so two touching boundary cells suffice for gap 2.
  const owner = new Int32Array(cells.length);
  function bridge(): number[] | undefined {
    owner.fill(-1);
    for (let i = 0; i < cells.length; i++) {
      if (cells[i]) continue;
      for (const j of adjacent(i)) {
        if (!cells[j]) continue;
        if (owner[i] === -1) owner[i] = j;
        else if (root(owner[i]!) !== root(j)) return [i];
      }
    }
    if (maxGap < 2 || ops.length + 2 > MAX_CELLS) return;
    for (let i = 0; i < cells.length; i++) {
      const a = owner[i]!;
      if (a < 0) continue;
      for (const j of adjacent(i)) {
        const b = owner[j]!;
        if (j <= i || b < 0 || root(a) === root(b)) continue;
        return [i, j];
      }
    }
  }
  while (components > 1 && ops.length < MAX_CELLS) {
    const path = bridge();
    if (!path) break;
    for (const i of path) fill(i, cells[owner[i]!]!);
  }
  return ops;
}

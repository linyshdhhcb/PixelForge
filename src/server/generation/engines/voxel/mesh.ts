import { setImmediate } from "node:timers/promises";
import { ColorUtils } from "@gltf-transform/core";
import type { VoxelRecipe } from "@/contracts/voxel";
import { DomainFailure } from "../../../errors";

const MAX_QUADS = 15_000;
const CELLS_PER_METRE = 16;

function invalid(reason: string): never {
  throw new DomainFailure("validation_failed", "Invalid voxel mesh", { reason });
}

// The cyclic axes ensure that +u cross +v always points in the positive normal direction.
function xyz(axis: number, plane: number, u: number, v: number) {
  if (axis === 0) return [plane, u, v] as const;
  if (axis === 1) return [v, plane, u] as const;
  return [u, v, plane] as const;
}

/** Consume a maximal same-colour rectangle, scanning rows first for deterministic splits. */
function rectangle(mask: Uint8Array, n: number, start: number, color: number) {
  const u = start % n, v = Math.floor(start / n);
  let width = 1, height = 1;
  while (u + width < n && mask[start + width] === color) width++;
  rows: while (v + height < n) {
    for (let i = 0; i < width; i++) {
      if (mask[start + height * n + i] !== color) break rows;
    }
    height++;
  }
  for (let row = start; row < start + height * n; row += n) mask.fill(0, row, row + width);
  return { u, v, width, height };
}

// Axis-aligned triangles on a 1/16 m lattice allow an exact signed volume check.
function validateMesh(positions: number[], normals: number[], indices: number[], occupied: number) {
  if (!indices.length) invalid("voxel_empty");
  if (!positions.every(Number.isFinite)) invalid("voxel_position");
  let sixVolumes = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i]! * 3, b = indices[i + 1]! * 3, c = indices[i + 2]! * 3;
    if (Math.min(a, b, c) < 0 || Math.max(a, b, c) >= positions.length) invalid("voxel_index");
    const axis = normals[a] ? 0 : normals[a + 1] ? 1 : 2;
    const u = (axis + 1) % 3, v = (axis + 2) % 3;
    const cross = (positions[b + u]! - positions[a + u]!) * (positions[c + v]! - positions[a + v]!)
      - (positions[b + v]! - positions[a + v]!) * (positions[c + u]! - positions[a + u]!);
    const plane = positions[a + axis]!;
    if (plane !== positions[b + axis] || plane !== positions[c + axis] || cross * normals[a + axis]! <= 0) {
      invalid("voxel_triangle");
    }
    sixVolumes += plane * cross;
  }
  if (sixVolumes * CELLS_PER_METRE ** 3 !== 6 * occupied) invalid("voxel_volume");
}

/** One mask per outward face plane. Adjacent occupied cells hide each other even across colours. */
export async function meshVoxels(
  grid: VoxelRecipe["grid"], palette: string[], data: Uint8Array, signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  if (data.length !== grid ** 3) invalid("voxel_grid_size");
  const linear = palette.map(hex => ColorUtils.hexToFactor(Number.parseInt(hex.slice(1), 16), [0, 0, 0]));
  const positions: number[] = [], normals: number[] = [], colors: number[] = [], indices: number[] = [];
  const strides = [1, grid, grid * grid];
  const mask = new Uint8Array(grid * grid);
  for (let axis = 0; axis < 3; axis++) {
    const depth = strides[axis]!, du = strides[(axis + 1) % 3]!, dv = strides[(axis + 2) % 3]!;
    for (const sign of [-1, 1]) {
      await setImmediate();
      const normal = xyz(axis, sign, 0, 0);
      for (let layer = 0; layer < grid; layer++) {
        signal?.throwIfAborted();
        const boundary = layer + sign < 0 || layer + sign >= grid;
        for (let v = 0; v < grid; v++) {
          let cell = layer * depth + v * dv;
          for (let u = 0; u < grid; u++, cell += du) {
            mask[v * grid + u] = boundary || !data[cell + sign * depth] ? data[cell]! : 0;
          }
        }
        const plane = layer + (sign > 0 ? 1 : 0);
        for (let start = 0; start < mask.length; start++) {
          const color = mask[start]!;
          if (!color) continue;
          if (indices.length >= MAX_QUADS * 6) invalid("voxel_quad_limit");
          const rgb = linear[color - 1];
          if (!rgb) invalid("voxel_color");
          const { u, v, width, height } = rectangle(mask, grid, start, color);
          const first = positions.length / 3;
          for (const [i, j] of [[u, v], [u + width, v], [u + width, v + height], [u, v + height]] as const) {
            const [x, y, z] = xyz(axis, plane, i, j);
            positions.push((x - grid / 2) / CELLS_PER_METRE, y / CELLS_PER_METRE, (z - grid / 2) / CELLS_PER_METRE);
            normals.push(...normal);
            colors.push(...rgb);
          }
          if (sign > 0) indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
          else indices.push(first, first + 2, first + 1, first, first + 3, first + 2);
        }
      }
    }
  }
  validateMesh(positions, normals, indices, data.reduce((count, c) => count + Number(c !== 0), 0));
  return {
    positions: Float32Array.from(positions), normals: Float32Array.from(normals),
    colors: Float32Array.from(colors), indices: Uint16Array.from(indices),
  };
}

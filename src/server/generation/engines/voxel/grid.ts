import { VOXEL_LIMITS, VoxelRecipe } from "@/contracts/voxel";
import { canonicalJson } from "@/domain/canonical-json";
import { DomainFailure } from "../../../errors";

type Operation = VoxelRecipe["parts"][number]["ops"][number];
type Shape = Exclude<Operation, { op: "repeat" | "mirror" }>;

function invalid(reason: string, partIndex?: number, operationIndex?: number): never {
  throw new DomainFailure("validation_failed", "Invalid voxel recipe", {
    reason, ...(partIndex !== undefined && { partIndex }), ...(operationIndex !== undefined && { operationIndex }),
  });
}

function expand(op: Operation, grid: number): Shape[] {
  if (op.op === "mirror") {
    const { shape } = op;
    const axis = { x: 0, y: 1, z: 2 }[op.axis];
    const min = [...shape.min], max = [...shape.max];
    min[axis] = grid - 1 - shape.max[axis]!;
    max[axis] = grid - 1 - shape.min[axis]!;
    return [shape, { ...shape, min, max }];
  }
  if (op.op === "repeat") {
    const { count, shape, step } = op;
    return Array.from({ length: count }, (_, i) => ({
      ...shape, min: shape.min.map((v, a) => v + i * step[a]!), max: shape.max.map((v, a) => v + i * step[a]!),
    }));
  }
  return [op];
}

function plan(recipe: VoxelRecipe) {
  const { grid, palette, parts } = recipe;
  const shapes: Shape[] = [];
  const names = new Set<string>();
  let operations = 0, scanned = 0;
  for (const [partIndex, part] of parts.entries()) {
    if (names.has(part.id)) invalid("voxel_duplicate_part", partIndex);
    names.add(part.id);
    for (const [index, op] of part.ops.entries()) {
      if (++operations > VOXEL_LIMITS.operations) invalid("voxel_operation_limit", partIndex, index);
      const copies = expand(op, grid);
      if (shapes.length + copies.length > VOXEL_LIMITS.expanded) invalid("voxel_expansion_limit", partIndex, index);
      for (const shape of copies) {
        if (shape.op !== "erase" && shape.c > palette.length) invalid("voxel_color", partIndex, index);
        let volume = 1;
        for (let axis = 0; axis < 3; axis++) {
          const lo = shape.min[axis]!, hi = shape.max[axis]!;
          if (lo < 0 || lo > hi || hi >= grid) invalid("voxel_bounds", partIndex, index);
          volume *= hi - lo + 1;
        }
        scanned += volume;
        if (scanned > VOXEL_LIMITS.scanned) invalid("voxel_scan_limit", partIndex, index);
        shapes.push(shape);
      }
    }
  }
  return { shapes, scanned };
}

/** Internal rasterizer for bounded primitives, shared by preview and final compilation. */
export function paintPrimitive(data: Uint8Array, n: number, shape: Shape) {
  const x0 = shape.min[0]!, y0 = shape.min[1]!, z0 = shape.min[2]!;
  const x1 = shape.max[0]!, y1 = shape.max[1]!, z1 = shape.max[2]!;
  const color = shape.op === "erase" ? 0 : shape.c;
  // Cross-multiply the cell-centre test so mirrored boundaries agree exactly. All values are < 3 * 48^6.
  const xx = (x1 - x0 + 1) ** 2, yy = (y1 - y0 + 1) ** 2, zz = (z1 - z0 + 1) ** 2;
  for (let z = z0; z <= z1; z++) {
    for (let y = y0; y <= y1; y++) {
      const offset = n * (y + n * z);
      if (shape.op !== "ellipsoid") {
        data.fill(color, offset + x0, offset + x1 + 1);
        continue;
      }
      const remaining = xx * yy * zz - (2 * y - y0 - y1) ** 2 * xx * zz - (2 * z - z0 - z1) ** 2 * xx * yy;
      for (let x = x0; x <= x1; x++) {
        if ((2 * x - x0 - x1) ** 2 * yy * zz <= remaining) data[offset + x] = color;
      }
    }
  }
}

function measure(data: Uint8Array, n: number) {
  const seen = new Uint8Array(data.length);
  const queue = new Uint32Array(data.length);
  let components = 0, occupied = 0, grounded = false;
  let head = 0;
  function visit(i: number) {
    if (data[i] && !seen[i]) {
      seen[i] = 1;
      queue[occupied++] = i;
    }
  }
  for (let i = 0; i < data.length; i++) {
    if (!data[i] || seen[i]) continue;
    components++;
    visit(i);
    while (head < occupied) {
      const at = queue[head++]!;
      const x = at % n, y = Math.floor(at / n) % n;
      if (x > 0) visit(at - 1);
      if (x < n - 1) visit(at + 1);
      if (y === 0) grounded = true;
      else visit(at - n);
      if (y < n - 1) visit(at + n);
      if (at >= n * n) visit(at - n * n);
      if (at < data.length - n * n) visit(at + n * n);
    }
  }
  if (!occupied) invalid("voxel_empty");
  if (!grounded) invalid("voxel_not_grounded");
  return { components, occupied };
}

/** Revalidate at execution as persisted recipes can outlive the originating agent session. */
export function compileVoxels(recipe: VoxelRecipe) {
  const checked = VoxelRecipe.safeParse(recipe);
  if (!checked.success) {
    const path = checked.error.issues[0]?.path;
    invalid("voxel_schema", typeof path?.[1] === "number" ? path[1] : undefined, typeof path?.[3] === "number" ? path[3] : undefined);
  }
  if (Buffer.byteLength(canonicalJson(checked.data)) > VOXEL_LIMITS.recipeBytes) invalid("voxel_recipe_limit");
  const { grid } = checked.data;
  const { shapes, scanned } = plan(checked.data);
  const data = new Uint8Array(grid ** 3);
  for (const shape of shapes) paintPrimitive(data, grid, shape);
  return { data, ...measure(data, grid), expanded: shapes.length, scanned };
}

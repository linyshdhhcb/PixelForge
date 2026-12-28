import { VOXEL_LIMITS, VoxelRecipe } from "@/contracts/voxel";
import { canonicalJson } from "@/domain/canonical-json";
import { DomainFailure } from "../../../errors";
import { projectParts } from "./part-grid";
import { weld } from "./weld";
import { carveFourViews } from "ply2d/importers/carve";

type Operation = Exclude<VoxelRecipe["parts"][number]["ops"][number], { op: "views" }>;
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
      if (op.op === "views") invalid("voxel_mixed_views", partIndex, index);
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

function measure(data: Uint8Array, n: number, regions?: {start:number; count:number}[]) {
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
    const before=occupied;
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
    regions?.push({start:i,count:occupied-before});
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
  const { slices, parts, version, palette } = checked.data;
  if (version === "voxel-recipe/3") {
    if (!slices || parts.length) invalid("voxel_slice_schema");
    const raw = Buffer.from(slices, "base64"), height = raw.length / 1024;
    if (raw.toString("base64") !== slices || !Number.isInteger(height) || height < 12 ||
        height > Math.min(grid,40) || raw.some(c => c > palette.length)) invalid("voxel_slice_data");
    const data = new Uint8Array(grid ** 3), pad = (grid - 32) / 2;
    for (let h=0; h<height; h++) {
      const layer = raw.subarray(h*1024,(h+1)*1024);
      if (!layer.some(Boolean)) invalid("voxel_empty_layer");
      for (let y=0;y<32;y++) data.set(layer.subarray(y*32,y*32+32),pad+grid*(h+grid*(pad+y)));
    }
    const regions:{start:number;count:number}[]=[];
    const stats=measure(data,grid,regions);
    const detached=regions.sort((a,b)=>b.count-a.count).slice(1,9).map(({start,count})=>({
      x:start%grid-pad,y:Math.floor(start/(grid*grid))-pad,z:Math.floor(start/grid)%grid,count
    }));
    return {data,...stats,detached,expanded:height,scanned:raw.length};
  }
  if (slices !== undefined || !parts.length) invalid("voxel_recipe_version");
  const ops = checked.data.parts.flatMap(part => part.ops);
  const viewOp = ops.find(op => op.op === "views");
  if ((checked.data.version === "voxel-recipe/2") !== Boolean(viewOp)) invalid("voxel_recipe_version");
  if (viewOp?.op === "views") {
    if (ops.length !== 1 || checked.data.parts.length !== 1) invalid("voxel_mixed_views");
    if ((viewOp.mapping || viewOp.finish) && !viewOp.layers) invalid("voxel_missing_parts");
    if (viewOp.layers) {
      if (viewOp.surface) invalid("voxel_mixed_views");
      const {data,views,scanned} = projectParts(viewOp.layers,grid,checked.data.palette.length,viewOp.finish ? checked.data.palette : undefined,!!viewOp.mapping);
      for (const key of ["top","side","front","back"] as const)
        if (views[key] !== viewOp[key]) invalid("voxel_projection");
      return {data,...measure(data,grid),expanded:viewOp.layers.length,scanned};
    }
    const images = (["top", "side", "front", "back"] as const).map(name => {
      const text = viewOp[name];
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text)) invalid("voxel_view_data");
      const values = Buffer.from(text, "base64");
      if (values.length !== grid * grid || values.toString("base64") !== text) invalid("voxel_view_data");
      const rgba = new Uint8Array(grid * grid * 4);
      for (let i = 0; i < values.length; i++) {
        const color = values[i]!;
        if (color > checked.data.palette.length) invalid("voxel_view_color");
        if (!color) continue;
        const hex = checked.data.palette[color - 1]!;
        rgba.set([parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16), 255], i * 4);
      }
      if (name === "back" && (viewOp.surface === "orthographic/2" || viewOp.surface === "orthographic/3")) {
        // A back-facing image's screen-left is world-right. Ply2d expects every
        // view in world coordinates, so mirror once before occupancy and coloring.
        for (let row=0; row<grid; row++) for (let x=0; x<Math.floor(grid/2); x++) {
          const a=row*grid+x, b=row*grid+grid-1-x;
          [values[a],values[b]] = [values[b]!,values[a]!];
          for (let channel=0;channel<4;channel++) [rgba[a*4+channel],rgba[b*4+channel]] = [rgba[b*4+channel]!,rgba[a*4+channel]!];
        }
      }
      return { width:grid, height:grid, data:rgba, indices:values };
    });
    const volume = carveFourViews({ top:images[0]!, side:images[1]!, front:images[2]!, back:images[3]! }, { shade:0, normals:false });
    const data = new Uint8Array(grid ** 3), occ = volume.occ, rgb = volume.rgb;
    const colors = checked.data.palette.map(hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)));
    for (let z = 0; z < grid; z++) for (let y = 0; y < grid; y++) for (let x = 0; x < grid; x++) {
      const i = x + grid * (y + grid * z);
      if (!occ[i]) continue;
      // Preserve the actual palette indices on visible orthographic surfaces.
      // The upstream carver's nearest-edge color can sample a different face (or a
      // transparent hole); use it only as a fallback for unprojectable cells.
      const row = grid - 1 - z;
      const projected = (z === grid - 1 || !occ[i + grid * grid]) ? images[0]!.indices[y * grid + x] :
        (y === grid - 1 || !occ[i + grid]) ? images[2]!.indices[row * grid + x] :
        (y === 0 || !occ[i - grid]) ? images[3]!.indices[row * grid + x] :
        (x === 0 || !occ[i - 1] || x === grid - 1 || !occ[i + 1]) ? images[1]!.indices[row * grid + y] : 0;
      if (viewOp.surface && projected) { data[x + grid * (z + grid * y)] = projected; continue; }
      let best = 0, min = Infinity;
      for (let c = 0; c < colors.length; c++) {
        const d = colors[c]!.reduce((sum, value, k) => sum + (value - rgb[i * 3 + k]!) ** 2, 0);
        if (d < min) { min = d; best = c; }
      }
      data[x + grid * (z + grid * y)] = best + 1;
    }
    if (viewOp.surface === "orthographic/3" && measure(data, grid).components > 1) {
      for (const join of weld(data, grid, 2)) {
        if (join.op === "box") paintPrimitive(data, grid, join);
      }
    }
    return { data, ...measure(data, grid), expanded:1, scanned:grid ** 3 };
  }
  const { shapes, scanned } = plan(checked.data);
  const data = new Uint8Array(grid ** 3);
  for (const shape of shapes) paintPrimitive(data, grid, shape);
  return { data, ...measure(data, grid), expanded: shapes.length, scanned };
}

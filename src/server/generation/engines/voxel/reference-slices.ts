import sharp from "sharp";
import { ReferenceVolume } from "@/contracts/reference-voxel";
import type { VoxelRecipe } from "@/contracts/voxel";
import { readPngInfo } from "@/lib/media/png";
import { DomainFailure } from "@/server/errors";
import { compileVoxels } from "./grid";

type Front = { width: number; height: number; cells: Uint8Array; palette: string[] };
type Bounds = { left: number; top: number; width: number; height: number };

function reject(reason = "reference_volume"): never {
  throw new DomainFailure("validation_failed", "The reference cannot form one connected voxel object.", { reason });
}

// Check before reducing the resolution. A small gap between two objects must
// not turn them into a single approved shape merely because they share a bin.
function silhouette(data: Buffer, width: number, height: number): Bounds {
  let left = width, top = height, right = -1, bottom = -1, count = 0, start = 0;
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i++) {
    if (data[i * 4 + 3]! < 128) continue;
    const x = i % width, y = Math.floor(i / width);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
    mask[i] = 1;
    start = i;
    count++;
  }
  if (!count || count === mask.length) reject("reference_silhouette");
  const queue = new Uint32Array(count);
  let tail = 0;
  function visit(i: number) {
    if (mask[i]) {
      mask[i] = 0;
      queue[tail++] = i;
    }
  }
  visit(start);
  for (let head = 0; head < tail; head++) {
    const i = queue[head]!;
    if (i % width) visit(i - 1);
    if (i % width !== width - 1) visit(i + 1);
    if (i >= width) visit(i - width);
    if (i + width < mask.length) visit(i + width);
  }
  if (tail !== count) reject("reference_disconnected");
  return { left, top, width: right - left + 1, height: bottom - top + 1 };
}

function difference(a: number, b: number) {
  return 3 * ((a >> 16) - (b >> 16)) ** 2 + 4 * (((a >> 8) & 255) - ((b >> 8) & 255)) ** 2 +
    2 * ((a & 255) - (b & 255)) ** 2;
}

// Preserve dominant colours and scarce contrasting landmarks. Every palette
// entry is an actual source colour. No blended RGB or hidden alpha is imported.
function quantize(rgb: number[], counts: Map<number, number>) {
  if (counts.size < 2) reject("reference_silhouette");
  const order = [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)! || a - b);
  const palette = [order[0]!];
  const distance = new Map<number, number>();
  const nearest = new Map<number, number>();
  for (let slot = 0; slot < Math.min(12, order.length); slot++) {
    let farthest = -1, best = 0;
    for (const color of order) {
      const d = difference(color, palette[slot]!);
      if (d < (distance.get(color) ?? Infinity)) {
        distance.set(color, d);
        nearest.set(color, slot + 1);
      }
      const score = distance.get(color)! * (1 + Math.log2(counts.get(color)!));
      if (score > best) { best = score; farthest = color; }
    }
    if (slot < 11 && farthest >= 0) palette.push(farthest);
  }
  const cells = Uint8Array.from(rgb, c => c === -1 ? 0 : nearest.get(c)!);
  return { cells, palette: palette.map(c => "#" + c.toString(16).padStart(6, "0")) };
}

// Bin every source pixel exactly once when shrinking so a one-pixel support
// survives. When enlarging, duplicate whole texels with nearest sampling.
function project(data: Buffer, stride: number, box: Bounds, grid: 32 | 48): Front {
  const scale = Math.min(32 / box.width, Math.min(40, grid) / box.height);
  const width = Math.max(1, Math.round(box.width * scale));
  const height = Math.round(box.height * scale);
  if (height < 12) reject("reference_flat");
  const rgb = new Array<number>(width * height).fill(-1);
  const counts = new Map<number, number>();
  const accents: { index: number; color: number; contrast: number }[] = [];
  for (let row = 0; row < height; row++) for (let x = 0; x < width; x++) {
    const x0 = Math.floor(x * box.width / width), y0 = Math.floor(row * box.height / height);
    const x1 = Math.max(x0 + 1, Math.floor((x + 1) * box.width / width));
    const y1 = Math.max(y0 + 1, Math.floor((row + 1) * box.height / height));
    const bucket = new Map<number, number>();
    let main = -1, peak = 0;
    for (let sy = y0; sy < y1; sy++) for (let sx = x0; sx < x1; sx++) {
      const offset = ((box.top + sy) * stride + box.left + sx) * 4;
      if (data[offset + 3]! < 128) continue;
      const color = data.readUIntBE(offset, 3);
      const weight = (bucket.get(color) ?? 0) + 1;
      bucket.set(color, weight);
      if (weight > peak) { peak = weight; main = color; }
    }
    if (main === -1) continue;
    const index = row * width + x;
    rgb[index] = main;
    counts.set(main, (counts.get(main) ?? 0) + 1);
    let accent = main, contrast = 0;
    for (const c of bucket.keys()) {
      const d = difference(main, c);
      if (d > contrast) { contrast = d; accent = c; }
    }
    if (contrast) accents.push({ index, color: accent, contrast });
  }
  // Save one occurrence of a missed accent, never the last pixel of its host.
  let recovered = 0;
  for (const { index, color } of accents.sort((a, b) => b.contrast - a.contrast)) {
    if (recovered === 12) break;
    if (counts.has(color)) continue;
    const previous = rgb[index]!;
    if (counts.get(previous)! <= 1) continue;
    counts.set(previous, counts.get(previous)! - 1);
    counts.set(color, 1);
    rgb[index] = color;
    recovered++;
  }
  return { width, height, ...quantize(rgb, counts) };
}

// Compute exact distance to transparency, including the one-pixel frame
// outside the crop. Two row scans give each column's horizontal distances.
function profile({ width, height, cells }: Front, finish: ReferenceVolume["finish"]) {
  const across = new Uint16Array(cells.length);
  for (let base = 0; base < cells.length; base += width) {
    let edge = -1;
    for (let x = 0; x < width; x++) {
      if (!cells[base + x]) edge = x;
      across[base + x] = (x - edge) ** 2;
    }
    edge = width;
    for (let x = width - 1; x >= 0; x--) {
      if (!cells[base + x]) edge = x;
      across[base + x] = Math.min(across[base + x]!, (edge - x) ** 2);
    }
  }
  const radii = new Float64Array(cells.length);
  let peak = 0;
  for (let i = 0; i < cells.length; i++) {
    if (!cells[i]) continue;
    const y = Math.floor(i / width);
    let nearest = Math.min(across[i]!, (y + 1) ** 2, (height - y) ** 2);
    for (let dy = 1; dy * dy < nearest; dy++) {
      const dx2 = Math.min(across[i - dy * width]!, across[i + dy * width]!);
      nearest = Math.min(nearest, dx2 + dy * dy);
    }
    radii[i] = Math.sqrt(nearest) - 0.5;
    peak = Math.max(peak, radii[i]!);
  }
  if (finish === "bevel") return { peak, thickness: radii.map(r => Math.min(1, r * 2 / peak)) };

  // Union of inscribed balls, viewed along +Z. Wide regions form rounded
  // solids while a rim or handle only grows to its own local clearance.
  const squared = new Float64Array(cells.length);
  for (let i = 0; i < cells.length; i++) {
    if (!cells[i]) continue;
    const r = radii[i]!, span = Math.floor(r);
    for (let dy = -span; dy <= span; dy++) for (let dx = -span; dx <= span; dx++) {
      const j = i + dy * width + dx;
      const z2 = r * r - dx * dx - dy * dy;
      if (z2 > squared[j]!) squared[j] = z2;
    }
  }
  return { peak, thickness: squared.map(v => Math.sqrt(v) / peak) };
}

/** Local processing of the verified normalized PNG. Slice row 31 faces +Z,
 * image right is +X and the last occupied source row is world Y = 0. */
export async function referenceSlices(png: Uint8Array, options: ReferenceVolume): Promise<VoxelRecipe> {
  const parsed = ReferenceVolume.safeParse(options);
  const info = readPngInfo(png);
  if (!parsed.success || !info || png.length > 4_194_304 || info.width < 2 || info.height < 2 ||
      info.width > 1024 || info.height > 1024) reject();
  const { grid, depth, finish, back } = parsed.data;
  const data = await sharp(png, { limitInputPixels: 1_048_576, failOn: "warning" })
    .toColourspace("srgb").ensureAlpha().raw().toBuffer().catch(() => reject());
  const box = silhouette(data, info.width, info.height);
  const front = project(data, info.width, box, grid);
  const { width, height, cells, palette } = front;
  const { thickness, peak } = profile(front, finish);
  const raw = Buffer.alloc(height * 1024);
  const left = Math.floor((32 - width) / 2);
  // Cap the extrusion of an entirely thin silhouette. Two shared central
  // cells keep the two faces distinct and guarantee face-to-face contacts.
  const limit = Math.min(depth, Math.ceil(peak * 4));
  const spans = Uint8Array.from(thickness, t => Math.max(2, Math.round(limit * t)));
  // Weight by volume so a one-pixel dark outline does not dictate the back.
  const weights = new Uint32Array(palette.length + 1);
  cells.forEach((c, i) => { if (c) weights[c] = weights[c]! + spans[i]!; });
  const primary = weights.indexOf(Math.max(...weights));
  for (let i = 0; i < cells.length; i++) {
    if (!cells[i]) continue;
    const x = left + i % width, y = height - 1 - Math.floor(i / width);
    const span = spans[i]!;
    const rear = Math.floor((32 - span) / 2);
    for (let z = rear; z < rear + span; z++) {
      const plain = back === "plain" && z < rear + Math.ceil(span / 3);
      raw[y * 1024 + z * 32 + x] = plain ? primary : cells[i]!;
    }
  }
  const recipe: VoxelRecipe = { version: "voxel-recipe/3", grid, palette, parts: [], slices: raw.toString("base64") };
  if (compileVoxels(recipe).components !== 1) reject("reference_disconnected");
  return recipe;
}

import { createHash } from "node:crypto";
import { setImmediate } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import type { Document } from "@gltf-transform/core";
import sharp from "sharp";
import { z } from "zod";
import { VOXEL_FILES, VoxelRecipe } from "@/contracts/voxel";
import { readPngInfo } from "@/lib/media/png";
import { DomainFailure } from "@/server/errors";
import { meshPrimitives } from "@/server/rig-import/pose";
import { prepareSurfaces, renderPixels } from "@/server/rig-import/raster";

type Size = 64 | 128;
type Views = { cover: Uint8Array; atlas: Uint8Array; metadata: Record<string, unknown> };
const columns = 8, coverColumn = 1;
const pitch = Math.atan(0.5);
const Bounds = z.strictObject({
  halfWidth: z.number().positive().max(3), above: z.number().positive().max(4), below: z.number().nonnegative().max(1),
});
type Bounds = z.infer<typeof Bounds>;

function invalid(reason: string, column?: number): never {
  throw new DomainFailure("validation_failed", "Invalid voxel views", { reason, ...(column !== undefined && { column }) });
}

function colorsFor(palette: string[], size: Size) {
  if (size !== 64 && size !== 128) invalid("voxel_view_size");
  if (!VoxelRecipe.shape.palette.safeParse(palette).success) invalid("voxel_view_palette");
  return palette.map(hex => Number.parseInt(hex.slice(1), 16));
}

// Project camera positions from +Z towards +X. Bounds are relative to the model's ground origin.
function project(points: Float32Array, column: number, bounds: Bounds) {
  const yaw = column * Math.PI / 4, cos = Math.cos(yaw), sin = Math.sin(yaw);
  const c = Math.cos(pitch), s = Math.sin(pitch);
  const result = new Float32Array(points.length);
  for (let i = 0; i < points.length; i += 3) {
    const x = points[i]!, y = points[i + 1]!, z = points[i + 2]!;
    const depth = sin * x + cos * z;
    result[i] = cos * x - sin * z;
    result[i + 1] = c * y - s * depth;
    result[i + 2] = c * depth + s * y;
    bounds.halfWidth = Math.max(bounds.halfWidth, Math.abs(result[i]!));
    bounds.above = Math.max(bounds.above, result[i + 1]!);
    bounds.below = Math.max(bounds.below, -result[i + 1]!);
  }
  return result;
}

function camera(size: Size, bounds: Bounds) {
  if (!Bounds.safeParse(bounds).success) invalid("voxel_view_bounds");
  const { halfWidth, above, below } = bounds;
  // Leave three pixels before rounding to guarantee a transparent two-pixel border.
  const scale = (size - 6) / Math.max(2 * halfWidth, above + below);
  if (!Number.isFinite(scale)) invalid("voxel_view_bounds");
  const anchor = [size / 2, Math.round((size + (above - below) * scale) / 2)] as const;
  return { anchor, scale };
}

function describe(size: Size, palette: string[], bounds: Bounds, hashes: string[]) {
  const { anchor, scale } = camera(size, bounds);
  return {
    version: "voxel-views/1", size, columns, rows: 1, coverColumn, anchor, palette: [...palette],
    camera: { version: "voxel-camera/1", projection: "orthographic", pitchDegrees: pitch * 180 / Math.PI, scale, bounds },
    lighting: { version: "rig-raster/1", ambient: 0.52, diffuse: 0.48, screenDirection: [-0.35, -0.45, 0.82] },
    frames: hashes.map((sha256, column) => ({
      column, yaw: column * 45, rect: [column * size, 0, size, size], anchor: [...anchor], sha256,
    })),
  };
}

const rgb = (data: Uint8Array, offset: number) => data[offset]! << 16 | data[offset + 1]! << 8 | data[offset + 2]!;
const digest = (rgba: Uint8Array) => createHash("sha256").update(rgba).digest("hex");

function quantize(rgba: Uint8Array, colors: number[], cache: Map<number, number>) {
  for (let i = 0; i < rgba.length; i += 4) {
    if (!rgba[i + 3]) continue;
    const source = rgb(rgba, i);
    let nearest = cache.get(source);
    if (nearest === undefined) {
      let best = Infinity;
      nearest = colors[0]!;
      for (const color of colors) {
        const distance = (rgba[i]! - (color >> 16)) ** 2 + (rgba[i + 1]! - ((color >> 8) & 255)) ** 2
          + (rgba[i + 2]! - (color & 255)) ** 2;
        // A strict comparison preserves the first palette entry on ties.
        if (distance < best) { best = distance; nearest = color; }
      }
      cache.set(source, nearest);
    }
    rgba[i] = nearest >> 16;
    rgba[i + 1] = nearest >> 8;
    rgba[i + 2] = nearest;
  }
}

function encode(rgba: Uint8Array, width: number, height: number) {
  return sharp(rgba, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

/** Accept only the static, identity-transform document returned by readModels. */
export async function bakeViews(document: Document, palette: string[], size: Size, signal?: AbortSignal): Promise<Views> {
  signal?.throwIfAborted();
  const colors = colorsFor(palette, size);
  const root = document.getRoot(), nodes = root.listNodes();
  if (nodes.length !== 1 || !nodes[0]!.getMesh() || root.listTextures().length || root.listAnimations().length
    || root.listSkins().length) invalid("voxel_view_model");
  const meshes = meshPrimitives(nodes);
  if (meshes.length !== 1 || meshes[0]!.morphs.length) invalid("voxel_view_model");
  const surfaces = await prepareSurfaces(meshes);
  const bounds = { halfWidth: 0, above: 0, below: 0 };
  const views = Array.from({ length: columns }, (_, column) => {
    signal?.throwIfAborted();
    return project(meshes[0]!.positions, column, bounds);
  });
  const { anchor, scale } = camera(size, bounds);
  const screen = { size, scale, left: -anchor[0] / scale, top: anchor[1] / scale };
  const budget = { remaining: 50_000_000 };
  const atlas = Buffer.alloc(size * size * columns * 4);
  const hashes: string[] = [], cache = new Map<number, number>();
  let cover: Uint8Array;
  for (const [column, view] of views.entries()) {
    if (column) await setImmediate();
    signal?.throwIfAborted();
    let rgba: Uint8Array;
    try {
      rgba = renderPixels(surfaces, [view], screen, budget);
    } catch (error) {
      if (error instanceof DomainFailure && error.details?.reason === "raster_budget") invalid("voxel_view_budget", column);
      throw error;
    }
    quantize(rgba, colors, cache);
    if (column === coverColumn) cover = rgba;
    hashes.push(digest(rgba));
    for (let y = 0; y < size; y++) {
      atlas.set(rgba.subarray(y * size * 4, (y + 1) * size * 4), (y * columns + column) * size * 4);
    }
  }
  const [coverPng, atlasPng] = await Promise.all([encode(cover!, size, size), encode(atlas, columns * size, size)]);
  signal?.throwIfAborted();
  return { cover: coverPng, atlas: atlasPng, metadata: describe(size, palette, bounds, hashes) };
}

async function decode(bytes: Uint8Array, width: number, height: number, maxBytes: number) {
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > maxBytes) invalid("voxel_view_bytes");
  const snapshot = Buffer.from(bytes);
  const info = readPngInfo(snapshot);
  if (!info || info.width !== width || info.height !== height || info.bitDepth !== 8 || info.colorType !== 6
    || snapshot.subarray(-12).toString("hex") !== "0000000049454e44ae426082") invalid("voxel_view_png");
  try {
    const png = sharp(snapshot, { limitInputPixels: width * height, failOn: "warning" });
    if (((await png.metadata()).pages ?? 1) !== 1) invalid("voxel_view_png");
    return await png.raw().toBuffer();
  } catch {
    invalid("voxel_view_png");
  }
}

export async function inspectViews(views: Awaited<ReturnType<typeof bakeViews>>, palette: string[], size: Size,
  signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  const colors = new Set(colorsFor(palette, size));
  const { metadata } = views;
  const parsed = z.object({ camera: z.object({ bounds: Bounds }) }).safeParse(metadata);
  if (!parsed.success) invalid("voxel_view_metadata");
  const cover = await decode(views.cover, size, size, VOXEL_FILES.cover.maxBytes);
  signal?.throwIfAborted();
  const atlas = await decode(views.atlas, columns * size, size, VOXEL_FILES.atlas.maxBytes);
  const hashes: string[] = [], frame = Buffer.alloc(size * size * 4);
  for (let column = 0; column < columns; column++) {
    signal?.throwIfAborted();
    let occupied = 0;
    for (let y = 0; y < size; y++) {
      const row = (y * columns + column) * size * 4;
      atlas.copy(frame, y * size * 4, row, row + size * 4);
      for (let x = 0; x < size; x++) {
        const i = row + x * 4, alpha = atlas[i + 3];
        if (alpha === 0) continue;
        if (alpha !== 255) invalid("voxel_view_alpha", column);
        if (Math.min(x, y, size - 1 - x, size - 1 - y) < 2) invalid("voxel_view_clipped", column);
        if (!colors.has(rgb(atlas, i))) invalid("voxel_view_color", column);
        occupied++;
      }
    }
    if (!occupied) invalid("voxel_view_empty", column);
    if (column === coverColumn && !cover.equals(frame)) invalid("voxel_view_cover", column);
    hashes.push(digest(frame));
  }
  // Regenerate the contract to check every rect, yaw, origin and raw RGBA digest after JSON round-tripping.
  const expected = describe(size, palette, parsed.data.camera.bounds, hashes);
  if (!isDeepStrictEqual(metadata, expected) || Buffer.byteLength(JSON.stringify(expected)) > VOXEL_FILES.metadata.maxBytes)
    invalid("voxel_view_metadata");
}

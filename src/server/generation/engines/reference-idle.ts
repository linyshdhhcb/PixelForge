import type { AssetSpec } from "@/contracts/asset-plan";
import { rasterIR } from "@/contracts/asset-ir";
import { ReferencePose } from "@/contracts/reference-derivation";
import { ClipPayload } from "@/contracts/sprites";
import { ItemPayload } from "@/contracts/vfx-item";
import { sha256Hex } from "@/domain/manifest/verify-files";
import { readAtlas } from "@/lib/media/frame-quality";
import { readPngInfo } from "@/lib/media/png";
import { DomainFailure } from "../../errors";
import { animationGraphic } from "./animation/character-animation";
import { loopContinuity } from "./animation/loop-continuity";

const size = 64;
type Bounds = [number, number, number, number];
const index = (x: number, y: number) => (y * size + x) * 4;

function reject(): never {
  throw new DomainFailure("validation_failed", "This pose cannot preserve the head, markings and planted feet.", {
    reason: "reference_pose",
  });
}

// Find a connected path through the torso. Compression requires two identical
// pixels per column. For extension we can also grow a connected colour cluster,
// but never a lone accent. A straight cut might erase a badge or a belt.
function breathingLine(data: Buffer, [left, top, width, height]: Bounds, head: number, stretch?: "upper" | "lower") {
  const first = top + head;
  const last = first + Math.floor((height - head) / 2) - 2;
  // A one-row top margin only allows two shallow, closely matched lifts.
  const lower = top === 1 ? first + 2 : last;
  const target = stretch === "upper" ? first : stretch === "lower" ? lower : (first + last) / 2;
  const color = (x: number, y: number) => data.readUInt32BE(index(x, y));
  let paths = new Map<number, { cost: number; rows: number[] }>();
  for (let x = left; x < left + width; x++) {
    const next = new Map<number, { cost: number; rows: number[] }>();
    for (let y = first; y <= last; y++) {
      const ink = color(x, y + 1);
      const repeated = ink === color(x, y);
      if (!repeated) {
        if (!stretch) continue;
        const connected = ink === color(x, y + 2) || (x > 0 && ink === color(x - 1, y + 1)) ||
          (x < size - 1 && ink === color(x + 1, y + 1));
        if (!connected) continue;
      }
      const cost = Math.abs(y - target) + Number(!repeated);
      if (x === left) next.set(y, { cost, rows: [y] });
      for (let prev = y - 1; prev <= y + 1; prev++) {
        const path = paths.get(prev);
        if (!path) continue;
        const total = path.cost + cost + Math.abs(prev - y);
        if (total < (next.get(y)?.cost ?? Infinity)) next.set(y, { cost: total, rows: [...path.rows, y] });
      }
    }
    if (!next.size) return;
    paths = next;
  }
  return [...paths.values()].reduce((a, b) => a.cost <= b.cost ? a : b).rows;
}

function inspectPose(data: Buffer, bounds: Bounds, head: number) {
  const [left, top, width, height] = bounds;
  if (bounds.length !== 4 || !bounds.every(Number.isInteger) || left < 0 || top < 1 || width < 4 || height < head + 8 ||
      left + width > size || top + height > size) reject();
  const colors = new Set<string>();
  let foreground = 0, minX = size, maxX = -1;
  for (let y = 0; y < size; y++) {
    let occupied = false;
    for (let x = 0; x < size; x++) {
      const offset = index(x, y);
      if (!data[offset + 3]) continue;
      occupied = true;
      foreground++;
      minX = Math.min(x, minX);
      maxX = Math.max(x, maxX);
      colors.add("#" + data.toString("hex", offset, offset + 3));
    }
    if (occupied !== (y >= top && y < top + height)) reject();
  }
  if (minX !== left || maxX !== left + width - 1 || colors.size < 2 || foreground < 16) reject();
  return { colors: [...colors], foreground };
}

function breathingFrames(data: Buffer, bounds: Bounds, head: number, foreground: number) {
  const [left, top] = bounds;
  function breathe(line: number[], delta: -1 | 1, extra?: number[]) {
    const pixels = Buffer.from(data);
    line.forEach((cut, column) => {
      const x = left + column;
      const upper = extra ? Math.min(cut, extra[column]!) : 0;
      const start = top + Math.min(0, delta) - (extra ? 1 : 0);
      for (let y = start; y <= cut; y++) {
        const source = y - delta + (y < upper ? 1 : 0);
        pixels.writeUInt32BE(data.readUInt32BE(index(x, source)), index(x, y));
      }
    });
    return pixels;
  }
  const line = breathingLine(data, bounds, head);
  if (line) {
    const removed = line.filter((row, col) => data[index(left + col, row) + 3]).length;
    if (foreground - removed < 16) reject();
    return [data, breathe(line, -1), data, breathe(line, 1)];
  }

  // Dense shading can leave no duplicate row to compress. Raise the shoulders
  // first, then the chest. Every source pixel survives, including the return.
  const upper = breathingLine(data, bounds, head, "upper");
  const lower = breathingLine(data, bounds, head, "lower");
  if (!upper || !lower) reject();
  const shoulders = breathe(upper, -1);
  if (top < 2) {
    const chest = breathe(lower, -1);
    if (shoulders.equals(chest)) reject();
    return [data, shoulders, data, chest];
  }
  return [data, shoulders, breathe(lower, -1, upper), shoulders];
}

/** Local pixel processing on a preflighted single-frame reference. Orientation
 * and handedness are artist declarations. No facing is inferred or mirrored. */
export async function renderReferenceIdle(
  png: Uint8Array, bounds: Bounds, pose: ReferencePose, mode: "design" | "idle",
) {
  const info = readPngInfo(png);
  if (png.length > 4_194_304 || info?.width !== size || info.height !== size ||
      (mode !== "design" && mode !== "idle") || !ReferencePose.safeParse(pose).success) reject();
  const { data } = await readAtlas(png).catch(reject);
  const { colors, foreground } = inspectPose(data, bounds, pose.headHeight);
  const images = breathingFrames(data, bounds, pose.headHeight, foreground);
  if (loopContinuity(images, size)?.jump) reject();
  const [left, top, width, height] = bounds;
  const pivot: [number, number] = [left + Math.floor(width / 2), top + height - 1];
  const hash = sha256Hex(png);
  const key = "reference-" + hash.slice(0, 16);
  const name = mode === "design" ? "Character design" : "Idle";
  const spec: AssetSpec = {
    key, name, description: name, profile: "character", production: "npc", size,
    form: mode === "design" ? "still" : "clip",
    palette: { policy: "strict", colors },
    variant: { key: mode, label: name, direction: pose.direction, action: "idle",
      ...(mode === "idle" && { playback: "loop" as const }) },
    ...(mode === "idle" && { frameCount: 4 }),
  };
  if (mode === "design") {
    const payload = ItemPayload.parse({ itemKey: key, representations: [{
      role: "world", state: "default", fileId: "prop", rect: [0, 0, size, size],
      logicalSize: [size, size], sourceOffset: [0, 0], pivot,
    }] });
    const raster = rasterIR({ width: size, height: size, pivot }, hash);
    return { family: "item" as const, kind: "misc" as const, png, spec, payload, raster,
      width: size, height: size, pivot, foreground, paletteColors: colors.length };
  }
  const durations = [330, 250, 380, 250];
  const frames = images.map((pixels, i) => ({ pixels, pivot, anchors: { ground: pivot }, durationMs: durations[i]! }));
  const image = animationGraphic(spec, frames, "loop", {});
  const payload = ClipPayload.parse(image.catalog!.payload);
  const raster = rasterIR(image, sha256Hex(image.png));
  return { family: "character" as const, kind: "clip" as const, png: image.png, spec, payload, raster,
    width: image.width, height: image.height, pivot, foreground: image.foreground, paletteColors: image.paletteColors };
}

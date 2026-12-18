import { clipPlayback } from "@/domain/production/animation-playback";
import type { AssetSpec } from "@/contracts/asset-plan";
import type { DrawOp } from "@/contracts/pixelbolt-recipe";
import { ANIMATION_PIXEL_BUDGET } from "@/lib/media/animation-budget";
import { DomainFailure } from "../../../errors";
import { partOps, type GeometryDrawing, type GeometryPose } from "./geometry-recipe";
import type { NativeDrawing } from "./render";

type Point = { x: number; y: number };
type Transform = (p: Point) => Point;
const radians = (angle: number) => angle * Math.PI / 180;
const rounded = ({ x, y }: Point) => ({ x: Math.round(x), y: Math.round(y) });

function nativeOp(operation: DrawOp, transform: Transform, isRotated: boolean) {
  const project = (x: number, y: number) => rounded(transform({ x, y }));
  const { color } = operation;
  if (operation.op === "pixel") return { kind: "pixels", color, points: [project(operation.x, operation.y)] };
  if (operation.op === "line") return { kind: "line", color, from: project(operation.x, operation.y), to: project(operation.x2, operation.y2) };
  if (operation.op === "polygon") {
    return { kind: "polyline", color, fill: color, closed: true, points: operation.points.map(([x, y]) => project(x, y)) };
  }
  const { x, y, w, h } = operation;
  if (!isRotated) return { kind: operation.op, color, fill: color,
    rect: { ...project(x, y), width: w, height: h } };
  const center = { x: x + (w - 1) / 2, y: y + (h - 1) / 2 };
  if (w === 1 || h === 1) return { kind: "line", color, from: project(x, y), to: project(x + w - 1, y + h - 1) };
  const points = operation.op === "rect"
    ? [project(x, y), project(x + w - 1, y), project(x + w - 1, y + h - 1), project(x, y + h - 1)]
    : Array.from({ length: 24 }, (_, i) => {
      const theta = 2 * Math.PI * i / 24;
      return project(center.x + (w - 1) / 2 * Math.cos(theta), center.y + (h - 1) / 2 * Math.sin(theta));
    });
  return { kind: "polyline", color, fill: color, closed: true, points };
}

function fits(ops: ReturnType<typeof nativeOp>[], size: number) {
  const inside = ({ x, y }: Point) => x >= 0 && y >= 0 && x < size && y < size;
  return ops.every(op => {
    if ("rect" in op && op.rect) return inside(op.rect) && inside({ x: op.rect.x + op.rect.width - 1, y: op.rect.y + op.rect.height - 1 });
    if ("from" in op && op.from) return inside(op.from) && inside(op.to);
    return op.points?.every(inside);
  });
}

const mix = (from: number, to: number, t: number) => from + (to - from) * t;
const interpolation = (ease: GeometryPose["ease"], t: number) => ease === "hold" ? 0 : ease === "linear" ? t : t * t * (3 - 2 * t);

function layerPoses(drawing: GeometryDrawing, from: GeometryPose, to: GeometryPose, progress: number, size: number) {
  const t = interpolation(from.ease, progress);
  const current = new Map(from.changes.map(change => [change.part, change]));
  const next = new Map(to.changes.map(change => [change.part, change]));
  const world = new Map<string, { transform: Transform; rotated: boolean; hidden: boolean }>();
  const materials = new Map(drawing.materials.map(material => [material.name, material]));
  return drawing.parts.map(part => {
    const a = current.get(part.name);
    const b = next.get(part.name);
    const angle = mix(a?.angle ?? 0, b?.angle ?? 0, t);
    const dx = mix(a?.dx ?? 0, b?.dx ?? 0, t), dy = mix(a?.dy ?? 0, b?.dy ?? 0, t);
    const c = Math.cos(radians(angle)), s = Math.sin(radians(angle));
    const origin = part.pivot ?? drawing.pivot;
    const parent = part.parent ? world.get(part.parent) : undefined;
    const transform: Transform = point => {
      const x = point.x - origin.x, y = point.y - origin.y;
      const pointInParent = { x: origin.x + x * c - y * s + dx, y: origin.y + x * s + y * c + dy };
      return parent ? parent.transform(pointInParent) : pointInParent;
    };
    const rotated = angle % 360 !== 0 || (parent?.rotated ?? false);
    const hidden = a?.hidden === true || parent?.hidden === true;
    world.set(part.name, { transform, rotated, hidden });
    if (hidden) return [];
    const ops = partOps(a?.shapes ?? part.shapes, materials.get(part.material)!)!.map(op => nativeOp(op, transform, rotated));
    if (!fits(ops, size)) throw new DomainFailure("validation_failed",
      "Part " + part.name + " extends beyond the canvas between key poses at " + from.atMs + " ms.",
      { reason: "aseprite_pose_outside_canvas" });
    return ops;
  });
}

function motionDistance(from: GeometryPose, to: GeometryPose, radius: number) {
  const a = new Map(from.changes.map(change => [change.part, change]));
  const b = new Map(to.changes.map(change => [change.part, change]));
  let maximum = 0;
  for (const name of new Set([...a.keys(), ...b.keys()])) {
    const start = a.get(name), end = b.get(name);
    const travel = Math.hypot((end?.dx ?? 0) - (start?.dx ?? 0), (end?.dy ?? 0) - (start?.dy ?? 0))
      + Math.abs(radians((end?.angle ?? 0) - (start?.angle ?? 0))) * radius;
    maximum = Math.max(maximum, travel);
  }
  return maximum;
}

// Angles in authored intervals can intentionally include multiple turns. Only
// the implicit closing key is periodic. A 330° pose must approach 360°, not
// rewind by 330°. Include parts omitted from the first key (rest angle zero).
export function periodicPoses(motion: NonNullable<GeometryDrawing["motion"]>) {
  const poses = motion.poses.slice();
  const first = poses[0]!, last = poses.at(-1)!, prior = poses.at(-2)!;
  const closing: GeometryPose = { ...first, atMs: motion.durationMs, changes: [...first.changes] };
  let wrapped = false;
  for (const end of last.changes) {
    const index = closing.changes.findIndex(c => c.part === end.part);
    const start = closing.changes[index] ?? { part: end.part };
    const delta = (end.angle ?? 0) - (start.angle ?? 0);
    if (Math.abs(delta) < 180) continue;
    const turns = Math.sign(delta) * Math.round(Math.abs(delta) / 360);
    const equivalent = { ...start, angle: (start.angle ?? 0) + turns * 360 };
    if (index < 0) closing.changes.push(equivalent);
    else closing.changes[index] = equivalent;
    wrapped = true;
  }

  // Some drafts place a final key one display tick before the end, after a
  // double-length interval. Rebalance only that pair. Preserve explicit holds,
  // beat timestamps, total duration and steady rotation/translation speeds.
  const tail = motion.durationMs - last.atMs;
  const span = motion.durationMs - prior.atMs;
  let retimed = false;
  if (poses.length >= 4 && last.ease !== "hold" && prior.ease !== "hold" &&
      !motion.beatTimes?.includes(last.atMs)) {
    const times = poses.slice(1, -1).map((p, i) => p.atMs - poses[i]!.atMs).sort((a,b) => a - b);
    const cadence = times[Math.floor(times.length / 2)]!;
    if (tail * 2 < cadence && span - tail > cadence * 1.25) {
      const gap = Math.min(cadence, Math.floor(span / 2));
      const changes = last.changes.map(change => {
        const before = prior.changes.find(c => c.part === change.part);
        const after = closing.changes.find(c => c.part === change.part);
        const result = { ...change };
        for (const channel of ["dx", "dy", "angle"] as const) {
          const a = before?.[channel] ?? 0, b = after?.[channel] ?? 0;
          if (a === b) continue;
          // Relocate a key on an already uniform trajectory without slowing it down.
          if (Math.abs(mix(a, b, 1 - tail / span) - (change[channel] ?? 0)) > 0.001) continue;
          const value = mix(a, b, 1 - gap / span);
          if (channel === "angle" || Number.isInteger(value)) result[channel] = value;
        }
        return result;
      });
      poses[poses.length - 1] = { ...last, atMs: motion.durationMs - gap, changes };
      retimed = true;
    }
  }
  return { poses, closing, adjusted: wrapped || retimed };
}

export function compileAsepriteGeometry(drawing: GeometryDrawing, spec: AssetSpec, continuous = true, recordKeyTimes = false, sampling?: readonly number[]): NativeDrawing {
  const palette = [...new Set(drawing.materials.flatMap(({ name: _, ...tones }) =>
    Object.values(tones).filter((color): color is string => !!color).map(color => color.toLowerCase())))];
  const pivot = [drawing.pivot.x, drawing.pivot.y] as [number, number];
  const layers = drawing.parts.map(part => part.name);
  const motion = drawing.motion;
  if (!motion) {
    const rest = { atMs: 0, changes: [] };
    return { palette, pivot, layers, frames: [{ durationMs: 100, ops: layerPoses(drawing, rest, rest, 0, spec.size) }] };
  }

  const loop = clipPlayback(spec) === "loop";
  const cycle = loop && continuous ? periodicPoses(motion) : undefined;
  const poses = cycle?.poses ?? motion.poses;
  const intervals = poses.map((from, i) => {
    const next = poses[i + 1];
    const to = next ?? cycle?.closing ?? (loop ? poses[0]! : from);
    const span = (next?.atMs ?? motion.durationMs) - from.atMs;
    const travel = from.ease === "hold" ? 0 : motionDistance(from, to, spec.size / 3);
    const target = Math.max(1, Math.min(Math.ceil(span / 50), Math.ceil(travel)));
    return { from, to, span, target, pieces: 1 };
  });
  let remaining = spec.frameCount ?? Math.min(Math.floor(ANIMATION_PIXEL_BUDGET / spec.size ** 2),
    intervals.reduce((sum, interval) => sum + interval.target, 0));
  remaining -= intervals.length;
  // Preserve every authored pose. Add samples to the least sampled moving intervals first.
  while (remaining-- > 0) {
    const available = intervals.filter(interval => interval.pieces < (spec.frameCount ? interval.span : interval.target));
    const selected = available.reduce<typeof intervals[number] | undefined>((best, interval) =>
      !best || (interval.target > 1 ? 2 : 1) * interval.span / interval.pieces >
        (best.target > 1 ? 2 : 1) * best.span / best.pieces ? interval : best, undefined);
    if (!selected) break;
    selected.pieces++;
  }
  // Local edits retain the same authored exposure sheet, including in-between frames.
  if (sampling) {
    if (sampling.length !== intervals.length || intervals.some(({ span }, i) =>
      !Number.isInteger(sampling[i]) || sampling[i]! < 1 || sampling[i]! > span) ||
      sampling.reduce((sum, pieces) => sum + pieces, 0) > Math.floor(ANIMATION_PIXEL_BUDGET / spec.size ** 2)) {
      throw new DomainFailure("validation_failed", "Invalid frozen exposure sheet.");
    }
    intervals.forEach((interval, i) => { interval.pieces = sampling[i]!; });
  }
  const beats = new Map(motion.beatTimes?.map((time, index) => [time, index]));
  const frames = intervals.flatMap(({ from, to, span, pieces }) =>
    Array.from({ length: pieces }, (_, i) => {
      const tick = Math.floor(span * i / pieces);
      return { durationMs: Math.floor(span * (i + 1) / pieces) - tick,
        ...(recordKeyTimes && i === 0 && { keyAtMs: from.atMs }),
        ...(i === 0 && beats.has(from.atMs) && { beat: beats.get(from.atMs) }),
        ops: layerPoses(drawing, from, to, tick / span, spec.size) };
    }));
  const driver = layers.indexOf(motion.driver);
  if (new Set(frames.map(frame => JSON.stringify(frame.ops[driver]))).size < 2) {
    throw new DomainFailure("validation_failed", "Make the primary moving part move visibly at native pixel size.",
      { reason: "aseprite_primary_motion_flat" });
  }
  return { palette, pivot, layers, frames, motionDriver: motion.driver,
    ...(cycle && { loopCheck: { adjusted: cycle.adjusted } }) };
}

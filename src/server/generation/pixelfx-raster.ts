import { clearFrame, composite, createFrame, createFx, recipes } from "../../../vendor/pixelfx/index.js";
import { canonicalDigest } from "@/domain/canonical-json";
import type { AssetSpec, EffectStage } from "@/contracts/asset-plan";
import { DomainFailure } from "../errors";
import { withPalette, type Point } from "./ppae-raster";

export const nativeId = "0.3.1+5294518";
export type RecipeId = keyof typeof recipes;
export type StageFrame = { pixels: Uint8Array; durationMs: number; bounds: [number, number, number, number] | null; partial: number };
const directionAngle: Record<string, number> = { E: 0, SE: 45, S: 90, SW: 135, W: 180, NW: 225, N: 270, NE: 315 };

const ranges: Record<RecipeId, Partial<Record<EffectStage, readonly [number, number]>>> = {
  "frost-nova": { charge: [0, 0.42], release: [0.42, 0.66], impact: [0.66, 1.90], dissipate: [1.90, 3.4] },
  "flame-pillar": { charge: [0, 0.55], release: [0.55, 0.67], impact: [0.67, 1.95], dissipate: [1.95, 5] },
  "hit-spark": { impact: [0, 0.5] },
  "spirit-flame": { sustain: [0, 3] },
  snow: { sustain: [0, 12] },
};

export function effectIssue(reason: string) {
  return new DomainFailure("validation_failed", "PixelFX output failed validation", { reason });
}

function ramp(color: string) {
  const rgb = [1, 3, 5].map(i => Number.parseInt(color.slice(i, i + 2), 16));
  return [0.14, 0.24, 0.39, 0.57, 0.77, 1, 1.23, 1.55].map(weight =>
    "#" + rgb.map(value => Math.round(weight <= 1 ? value * weight : value + (255 - value) * (weight - 1))
      .toString(16).padStart(2, "0")).join(""));
}

// Retain bright one-pixel sparks when shrinking the native render.
function fitFrame(raw: Uint8Array, w: number, h: number, size: number, width: number, height: number, x: number, y: number) {
  const out = new Uint8Array(size * size * 4);
  for (let row = 0; row < height; row++) {
    const top = Math.floor(row * h / height), bottom = Math.ceil((row + 1) * h / height);
    for (let col = 0; col < width; col++) {
      const left = Math.floor(col * w / width), right = Math.ceil((col + 1) * w / width);
      let sample = -1, best = 0;
      for (let yy = top; yy < bottom; yy++) {
        for (let xx = left; xx < right; xx++) {
          const offset = (yy * w + xx) * 4;
          const score = raw[offset + 3]! * (512 + Math.max(raw[offset]!, raw[offset + 1]!, raw[offset + 2]!));
          if (score > best) { best = score; sample = offset; }
        }
      }
      if (sample >= 0) out.set(raw.subarray(sample, sample + 4), ((y + row) * size + x + col) * 4);
    }
  }
  return out;
}

export function inspectStageFrame(pixels: Uint8Array, size: number) {
  let left = size, top = size, right = -1, bottom = -1, partial = 0;
  for (let i = 0; i < size * size; i++) {
    const alpha = pixels[i * 4 + 3]!;
    if (!alpha) continue;
    const x = i % size, y = Math.floor(i / size);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
    partial += Number(alpha < 255);
  }
  const bounds: StageFrame["bounds"] = right < 0 ? null : [left, top, right + 1 - left, bottom + 1 - top];
  if (bounds && (left < 2 || top < 2 || right >= size - 2 || bottom >= size - 2)) throw effectIssue("frame_touches_atlas_boundary");
  return { bounds, partial };
}

export function renderStage(id: RecipeId, stage: EffectStage, spec: AssetSpec) {
  const time = ranges[id][stage];
  if (!time) throw effectIssue("unknown_stage_recipe");
  const [start, end] = time;
  const { size, effect, variant } = spec;
  const source = recipes[id];
  const nativeOrigin = source.meta.origin;
  const [w, h] = id === "hit-spark" ? [160, 160] : source.meta.size;
  const [ox, oy] = id === "hit-spark" ? [80, 80] : nativeOrigin;
  const ratio = Math.min((size - 4) / w, (size - 4) / h);
  const width = Math.round(w * ratio), height = Math.round(h * ratio);
  const x = Math.floor((size - width) / 2), y = Math.floor((size - height) / 2);
  const pivot: Point = [x + Math.round(ox * width / w), y + Math.round(oy * height / h)];
  const intensity = effect?.intensity ?? "medium";
  const multiplier = { low: 0.75, medium: 1, high: 1.22 }[intensity];
  const nativeColor = effect?.element === "arcane" ? "#a960ff" : id === "hit-spark" && effect?.element === "ice" ? "#53bcfa" : undefined;
  const color = (variant.color ?? spec.color ?? nativeColor)?.toLowerCase();
  const seed = spec.seed ?? parseInt(canonicalDigest({ key: spec.key, id }).slice(0, 8), 16);
  const options = {
    seed, x: ox, y: oy, angle: (directionAngle[variant.direction ?? "E"] ?? 0) * Math.PI / 180, light: multiplier,
    ...(typeof source.meta.options.reach === "number" && { reach: Math.round(source.meta.options.reach * multiplier) }),
    ...(id === "flame-pillar" && { height: Math.round(140 * multiplier) }),
    ...(color && { palette: ramp(color) }),
  };
  // The effect-only instance skips the stock preview actor, gallery background and baked scene art.
  const recipe = { ...source, meta: { ...source.meta, actor: 0 } };
  const instance = createFx(recipe, options);
  const native = createFrame(w, h), raw = new Uint8Array(w * h * 4);
  const playback: "loop" | "once" = source.meta.loop ? "loop" : "once";
  const naturalMs = id === "snow" ? 2400 : Math.round((end - start) * 1000);
  const ms = variant.stageDurationMs ?? naturalMs;
  const count = Math.max(3, Math.min(24, Math.round(naturalMs / 64)));
  let tick = 0;
  function draw(at: number) {
    while (tick < at) { instance.update(1 / 120); tick++; }
    clearFrame(native);
    instance.draw(native);
    composite(native, raw);
    return withPalette(fitFrame(raw, w, h, size, width, height, x, y), spec.palette);
  }
  const frames = Array.from({ length: count }, (_, i) => {
    const sampleTime = start + (end - start) * i / count;
    const pixels = draw(Math.round(sampleTime * 120));
    const durationMs = Math.round((i + 1) * ms / count) - Math.round(i * ms / count);
    return { pixels, durationMs, ...inspectStageFrame(pixels, size) };
  });
  if (frames.filter(frame => frame.bounds).length < 2 || frames.every(frame => Buffer.from(frame.pixels).equals(frames[0]!.pixels))) {
    throw effectIssue("empty_or_static_stage");
  }
  let loopClosure: boolean | undefined;
  if (playback === "loop") {
    const endInstance = createFx(recipe, options);
    endInstance.update(source.meta.duration);
    clearFrame(native);
    endInstance.draw(native);
    composite(native, raw);
    const firstAgain = withPalette(fitFrame(raw, w, h, size, width, height, x, y), spec.palette);
    loopClosure = Buffer.from(firstAgain).equals(frames[0]!.pixels);
    if (!loopClosure || frames.some(frame => !frame.bounds)) throw effectIssue("loop_does_not_close");
  }
  return { frames, pivot, playback, evidence: { recipe: id, upstream: nativeId, sourceSeconds: time, seed, color, intensity,
    direction: variant.direction, sourceCanvas: [w, h], loopClosure } };
}

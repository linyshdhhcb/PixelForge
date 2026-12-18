import { decode } from "fast-png";
import { z } from "zod";
import { EffectStage, type AssetSpec, type SlotOutput } from "@/contracts/asset-plan";
import { DurationMs, GridPoint, PosInt, Rect } from "@/contracts/common";
import type { VfxPayload } from "@/contracts/vfx-item";
import { effectProduction, effectProfiles, type EffectProduction } from "@/domain/production/effect-profiles";
import { animationFitsPixelBudget } from "@/lib/media/animation-budget";
import { readPngInfo } from "@/lib/media/png";
import type { AssetEngine, RenderContext } from "../registry";
import { rasterImage, type Graphic } from "../pixelbolt/pixelbolt";
import type { Point } from "../ppae/ppae-raster";
import { effectIssue, inspectStageFrame, nativeId, renderStage, type RecipeId, type StageFrame } from "./pixelfx-raster";

const version = `${nativeId}+stages.1`;
const supported = {
  "skill-effect": { ice: ["frost-nova", "burst"], fire: ["flame-pillar", "pillar"] },
  "hit-effect": { ice: ["hit-spark", "sparks"], fire: ["hit-spark", "sparks"], arcane: ["hit-spark", "sparks"] },
  "particle-effect": { fire: ["spirit-flame", "wisps"], arcane: ["spirit-flame", "wisps"] },
  "weather-effect": { ice: ["snow", "snow"] },
} as const;
const recipesByProfile = Object.entries(effectProfiles).map(([production, profile]) => ({
  profile: "effect", form: "clip", production: production as EffectProduction, sizes: profile.sizes,
  stages: profile.stages, elements: Object.keys(supported[production as EffectProduction]), loops: profile.loops,
} as const));

function recipeId(spec: AssetSpec): RecipeId | undefined {
  const production = effectProduction(spec.production);
  if (!production || !spec.effect || spec.profile !== "effect" || spec.form !== "clip" ||
      !effectProfiles[production].sizes.some(size => size === spec.size)) return;
  const types: Partial<Record<string, readonly [RecipeId, string]>> = supported[production];
  const choice = types[spec.effect.element];
  if (!choice || (spec.effect.shape && spec.effect.shape !== choice[1])) return;
  const stage = spec.variant.effectStage;
  if (stage === "sequence" ? production === "skill-effect" : effectProfiles[production].stages.some(item => item === stage)) return choice[0];
}

function impactRecipeId(spec: AssetSpec): RecipeId | undefined {
  const { effect, variant } = spec;
  if (spec.profile !== "effect" || spec.form !== "clip" || spec.production !== "hit-effect" ||
      variant.effectStage !== "impact" || !effectProfiles["hit-effect"].sizes.some(size => size === spec.size)) return;
  if (effect?.shape === "shield" && effect.element === "arcane" && (!variant.direction || variant.direction === "E") &&
      (!effect.intensity || effect.intensity === "medium")) return "shield-block";
  if (effect?.shape === "explosion" && effect.element === "fire") return "small-explosion";
}

type Segment = {
  stage: EffectStage; pivot: Point; frames: StageFrame[]; playback: "loop" | "once";
  sourceRevisionId?: string; evidence: Record<string, unknown>;
};

export function packEffect(spec: AssetSpec, segments: Segment[]): Graphic {
  const { size } = spec;
  const first = segments[0]!;
  const loop = first.playback === "loop";
  const count = segments.reduce((total, segment) => total + segment.frames.length, 0);
  if (count === 0) throw effectIssue("empty_effect_atlas");
  const columns = Math.min(count, 8);
  const width = columns * size, height = Math.ceil(count / columns) * size;
  if (!animationFitsPixelBudget(width, height)) throw effectIssue("animation_pixel_budget_exceeded");
  const pixels = new Uint8Array(width * height * 4);
  const events: NonNullable<VfxPayload["events"]> = [];
  const stages: NonNullable<VfxPayload["stages"]> = [];
  let index = 0, elapsed = 0;
  const frames = segments.flatMap(segment => {
    if (segment.playback !== first.playback || !segment.pivot.every((coord, i) => coord === first.pivot[i])) {
      throw effectIssue("incompatible_stage_pivot_or_playback");
    }
    const durationMs = segment.frames.reduce((ms, frame) => ms + frame.durationMs, 0);
    stages.push({ stage: segment.stage, firstFrame: index, frameCount: segment.frames.length,
      durationMs, ...(segment.sourceRevisionId && { sourceRevisionId: segment.sourceRevisionId }) });
    events.push({ name: segment.stage === "sustain" ? "loop-start" : segment.stage, frameId: `${segment.stage}-1`, atMs: elapsed });
    elapsed += durationMs;
    return segment.frames.map((frame, i) => {
      const x = (index % columns) * size, y = Math.floor(index / columns) * size;
      index++;
      for (let row = 0; row < size; row++) {
        const offset = row * size * 4;
        pixels.set(frame.pixels.subarray(offset, offset + size * 4), ((y + row) * width + x) * 4);
      }
      const rect: [number, number, number, number] = [x, y, size, size];
      return { name: `${segment.stage}-${i + 1}`, rect, durationMs: frame.durationMs, bounds: frame.bounds, partial: frame.partial };
    });
  });
  const partial = frames.some(frame => frame.partial > 0);
  const kind = loop ? "loop" : spec.variant.effectStage === "impact" ? "impact" : "burst";
  const attachments = { emit: first.pivot };
  const playback: "loop" | "once" = loop ? "loop" : "once";
  const alpha = partial ? "partial" : "binary";
  const preview = { kind: "animation" as const, playback,
    frames: frames.map(({ name, rect, durationMs }) => ({ name, rect, durationMs })),
    stages: stages.map(({ sourceRevisionId, ...stage }) => stage) };
  return {
    ...rasterImage(pixels, width, height, { minColors: 1 }),
    pivot: first.pivot, preview,
    metadata: { stages, events, pivot: first.pivot, attachments, playback, alpha, totalDurationMs: elapsed,
      effect: spec.effect, seed: spec.seed, direction: spec.variant.direction, logicalSize: [size, size],
      framesQA: frames.map(({ bounds, partial }) => ({ bounds, partial })),
      sources: segments.map(segment => segment.evidence) },
    catalog: { family: "vfx", kind, payload: {
      logicalSize: [size, size], pivot: first.pivot, loop, blendMode: "normal", alpha, attachments, stages, events,
      frames: frames.map(({ name, rect, durationMs, bounds }) => ({
        frameId: name, fileId: bounds ? "prop" : null, rect: bounds ? rect : null, durationMs, sourceOffset: [0, 0],
      })),
    } satisfies VfxPayload },
  };
}

const stageSidecar = z.object({
  pivot: GridPoint,
  stages: z.array(z.object({ stage: EffectStage, frameCount: PosInt })).length(1),
  sources: z.array(z.record(z.string(), z.unknown())).length(1),
  preview: z.object({ kind: z.literal("animation"), playback: z.literal("once"),
    frames: z.array(z.object({ rect: Rect, durationMs: DurationMs })).min(2) }),
});

function verifyDigest(bytes: Uint8Array, expected: string) {
  if (new Bun.CryptoHasher("sha256").update(bytes).digest("hex") !== expected) throw effectIssue("stage_hash_mismatch");
}

export async function loadStage(ctx: RenderContext, dependency: SlotOutput & { slotId: string }, size: number): Promise<Segment> {
  if (!dependency.metadataSha256) throw effectIssue("missing_stage_metadata");
  const [raw, png] = await Promise.all([ctx.readDependency(dependency.slotId, "json"), ctx.readDependency(dependency.slotId, "png")]);
  verifyDigest(raw, dependency.metadataSha256);
  verifyDigest(png, dependency.sha256);
  const info = readPngInfo(png);
  if (!info || info.width > 8 * size || info.width % size || info.height % size ||
      !animationFitsPixelBudget(info.width, info.height) || info.colorType !== 6 || info.bitDepth !== 8) {
    throw effectIssue("invalid_stage_png");
  }
  const parsed = stageSidecar.safeParse(JSON.parse(new TextDecoder().decode(raw)));
  if (!parsed.success) throw effectIssue("invalid_stage_metadata");
  const sidecar = parsed.data;
  const stage = sidecar.stages[0]!;
  if (stage.frameCount !== sidecar.preview.frames.length || stage.frameCount > info.width * info.height / (size * size) ||
      !dependency.slotId.endsWith(`:${stage.stage}`)) {
    throw effectIssue("invalid_stage_frame_count");
  }
  const atlas = decode(png);
  if (!(atlas.data instanceof Uint8Array) || atlas.channels !== 4) throw effectIssue("invalid_stage_channels");
  const data = atlas.data;
  const frames = sidecar.preview.frames.map(({ rect: [x, y, w, h], durationMs }) => {
    if (w !== size || h !== size || x < 0 || y < 0 || x + w > atlas.width || y + h > atlas.height) throw effectIssue("invalid_stage_rect");
    const pixels = new Uint8Array(size * size * 4);
    for (let row = 0; row < h; row++) {
      const start = ((y + row) * atlas.width + x) * 4;
      pixels.set(data.subarray(start, start + size * 4), row * size * 4);
    }
    return { pixels, durationMs, ...inspectStageFrame(pixels, size) };
  });
  return { stage: stage.stage, pivot: sidecar.pivot, frames, playback: "once", sourceRevisionId: dependency.revisionId,
    evidence: sidecar.sources[0]! };
}

export async function assembleEffect(spec: AssetSpec, ctx: RenderContext) {
  const segments = await Promise.all(ctx.dependencies.map(dependency => loadStage(ctx, dependency, spec.size)));
  if (segments.length < 2) throw effectIssue("missing_sequence_stages");
  return packEffect(spec, segments);
}

export const pixelfxEngine: AssetEngine = {
  id: "pixelfx", version,
  capabilities: () => recipesByProfile,
  supports: spec => Boolean(recipeId(spec)),
  estimate: spec => ({ modelRuns: 0, outputBytes: (spec.variant.effectStage === "sequence" ? 256 : 96) * 1024 }),
  async prepare(spec) {
    return { recipe: recipeId(spec), stage: spec.variant.effectStage, version };
  },
  async generate(prepared, spec, ctx) {
    const recipe = recipeId(spec);
    const stage = spec.variant.effectStage;
    if (!stage || !recipe || (prepared as { recipe?: string })?.recipe !== recipe) throw effectIssue("invalid_effect_recipe");
    if (stage !== "sequence") return packEffect(spec, [{ stage, ...renderStage(recipe, stage, spec) }]);
    return assembleEffect(spec, ctx);
  },
  inspect: ({ foreground, paletteColors }) => ({ foreground, paletteColors }),
};

export const pixelfxImpactEngine: AssetEngine = {
  ...pixelfxEngine,
  version: `${nativeId}+impacts.1`,
  capabilities: () => [{ profile: "effect", form: "clip", production: "hit-effect", sizes: effectProfiles["hit-effect"].sizes,
    stages: ["impact"], elements: ["arcane"], shapes: ["shield"], directions: ["E"], loops: false },
  { profile: "effect", form: "clip", production: "hit-effect", sizes: effectProfiles["hit-effect"].sizes,
    stages: ["impact"], elements: ["fire"], shapes: ["explosion"], loops: false }],
  supports: spec => Boolean(impactRecipeId(spec)),
  estimate: () => ({ modelRuns: 0, outputBytes: 256 * 1024 }),
  async prepare(spec) {
    return { recipe: impactRecipeId(spec) };
  },
  generate(prepared, spec) {
    const recipe = impactRecipeId(spec);
    if (!recipe || (prepared as { recipe?: string })?.recipe !== recipe) throw effectIssue("invalid_effect_recipe");
    return packEffect(spec, [{ stage: "impact", ...renderStage(recipe, "impact", spec) }]);
  },
};

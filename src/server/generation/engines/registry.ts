import { reviewingEngine } from "./review/service";
import { directedEngine } from "./motion/engine";
import { StillArtVersion } from "@/contracts/asset-plan";
import { stillEngine } from "./still-art/engine";
import { planCollection, renderAgentCollection, requestedGlyphs } from "./pixelbolt/agent-collections";
import { identityEngine } from "./identity/engine";
import { dedicatedDelivery, spriteCapabilities, validSpriteVariant } from "@/domain/production/sprite-contract";
import type { DrawingReference } from "@/agent/pixelbolt-references";
import type { AssetSpec, EffectStage, EngineChoice, PixelEnginePreference, SlotOutput } from "@/contracts/asset-plan";
import type { PropBrief } from "@/contracts/static-prop";
import { MapObjectPayload } from "@/contracts/world";
import { planAgentAnimation, renderAgentAnimation } from "./animation/agent-animation";
import { planAgentAutotile, renderAgentAutotile } from "./pixelbolt/agent-autotile";
import { planAgentMap, renderAgentMap, validateMapInputs } from "./map/agent-map";
import { planAgentRig, renderAgentRig } from "./animation/agent-rig";
import { planAgentStates, renderAgentState } from "./pixelbolt/agent-states";
import { drawingIssue, planArt, renderArt } from "./pixelbolt/pixelbolt-art";
import { PIXELBOLT_ENGINE, type Graphic } from "./pixelbolt/pixelbolt";
import { assembleEffect } from "./pixelfx/pixelfx";
import type { AsepriteReviewSettings, Execution } from "../../runtime-settings";
import { canonicalDigest } from "@/domain/canonical-json";
import { imageAssetEngine, legacyImageAssetEngine } from "./image-engine";
import { asepriteEngine, asepriteLegacyEngine, asepriteReviewedEngine, previousGeometryEngines } from "./aseprite/aseprite-engine";
import { asepriteAvailability } from "./aseprite/runtime";

export type PrepareContext = { artReference?: DrawingReference; execution?: Execution; dataDir: string; locale: PropBrief["locale"]; signal: AbortSignal; dependencies: (SlotOutput & { slotId: string })[];
  saveFallbackRecipe?: (recipe: unknown) => void;
  readDependencyMetadata?: (slotId: string) => Promise<unknown>; readPreviousMetadata?: () => Promise<unknown> };
export type RenderContext = { workDir: string; stagingDir?: string; signal: AbortSignal; dependencies: readonly (SlotOutput & { slotId: string })[];
  readDependency: (slotId: string, format: "png" | "json") => Promise<Uint8Array>;
  readPreviousMetadata?: () => Promise<Uint8Array> };
export type Capability = { profile: AssetSpec["profile"]; form: AssetSpec["form"]; sizes: readonly number[]; production?: AssetSpec["production"];
  archetypes?: readonly string[]; directions?: readonly string[]; actions?: readonly string[];
  expressions?: readonly string[]; seasons?: readonly string[]; growth?: readonly string[];
  stages?: readonly EffectStage[]; elements?: readonly string[]; shapes?: readonly string[]; loops?: boolean };

export interface AssetEngine {
  id: string;
  version: string;
  capabilities(): Capability[];
  supports(spec: AssetSpec): boolean;
  estimate(spec: AssetSpec): Pick<EngineChoice, "modelRuns" | "outputBytes">;
  preflight?(context: Pick<PrepareContext, "dataDir" | "signal">): Promise<void>;
  validateInputs?(spec: AssetSpec, context: Pick<PrepareContext, "dependencies" | "readDependencyMetadata">): Promise<void>;
  prepare(spec: AssetSpec, context: PrepareContext): Promise<unknown>;
  generate(recipe: unknown, spec: AssetSpec, context: RenderContext): Graphic | Promise<Graphic>;
  inspect(output: Graphic): { foreground: number; paletteColors: number };
}

const sizes = [16, 32, 64];
const capabilities: Capability[] = [
  ...spriteCapabilities(sizes),
  { profile: "prop", form: "still", production: "chest", sizes },
  { profile: "ui", form: "still", production: "button", sizes },
  { profile: "environment", form: "still", production: "map-object", sizes },
  ...([undefined, "decal", "terrain-texture", "fence"] as const).map(production => ({ profile: "tile" as const, form: "tile" as const, production, sizes })),
  ...(["skill-effect", "hit-effect", "particle-effect", "weather-effect"] as const).map(production => ({ profile: "effect" as const,
    form: "clip" as const, production, sizes: [...sizes, 128] })),
];

export const agentArtEngine: AssetEngine = {
  id: "pixelbolt",
  version: `${PIXELBOLT_ENGINE}+agent-art.1`,
  capabilities: () => capabilities,
  supports: spec => capabilities.some(capability => capability.profile === spec.profile && capability.form === spec.form &&
    capability.production === spec.production && capability.sizes.includes(spec.size)) &&
    !spec.variant.outfit && !spec.variant.frameEdit &&
    (dedicatedDelivery(spec) || validSpriteVariant(spec)) &&
    (spec.form === "clip" || spec.production !== "chest" || spec.variant.state === "open" || spec.variant.state === "closed") &&
    (spec.form === "clip" || spec.production !== "button" || ["normal", "hover", "disabled"].some(state => state === spec.variant.state)) &&
    (spec.profile === "effect" ? Boolean(spec.variant.effectStage) : !spec.variant.effectStage),
  estimate: spec => ({ modelRuns: spec.variant.effectStage === "sequence" ? 0 : 1,
    outputBytes: spec.form === "clip" ? 80 * 1024 : 32 * 1024 }),
  async prepare(spec, context) {
    if (spec.variant.effectStage === "sequence") return { type: "assemble-agent-stages/1" };
    if (spec.form === "clip") return planAgentAnimation(spec, context);
    if (spec.production === "chest" || spec.production === "button") return planAgentStates(spec, context);
    return planArt(spec, context, true);
  },
  generate(recipe, spec, context) {
    if (spec.variant.effectStage === "sequence") return assembleEffect(spec, context);
    if (spec.form === "clip") return renderAgentAnimation(recipe, spec);
    if (spec.production === "chest" || spec.production === "button") return renderAgentState(recipe, spec);
    const drawing = recipe as { drawing?: unknown; draftsReviewed?: number } | null;
    if (!drawing?.drawing || ![1, 2].includes(drawing.draftsReviewed ?? 0)) throw drawingIssue("missing_agent_art_geometry");
    const image = renderArt(drawing, spec);
    if (spec.production === "map-object") {
      const span = Math.ceil(spec.size / 16);
      const payload = MapObjectPayload.parse({ projection: "top_down", fileId: "prop", rect: [0, 0, spec.size, spec.size],
        logicalSize: [spec.size, spec.size], supportPoint: image.pivot, footprintCells: [span, span], collision: [], occlusionAboveY: null });
      return { ...image, metadata: { ...image.metadata, source: "agent-authored-geometry", mapObject: payload }, catalog: { family: "map", kind: "object", payload } };
    }
    return { ...image, metadata: { ...image.metadata, source: "agent-authored-geometry" } };
  },
  inspect: ({ foreground, paletteColors }) => ({ foreground, paletteColors }),
};

const autotileCapability: Capability = { profile: "tile", form: "tile", production: "autotile", sizes };
const mapCapability: Capability = { profile: "map", form: "layout", production: "farm-map", sizes: [16] };
const rigCapability: Capability = { profile: "character", form: "clip", production: "openbone", sizes: [32, 64] };
const matches = (spec: AssetSpec, capability: Capability) => spec.profile === capability.profile && spec.form === capability.form &&
  spec.production === capability.production && capability.sizes.includes(spec.size);
const collections: Capability[] = [
  { profile: "environment", form: "still", production: "background", sizes },
  { profile: "ui", form: "still", production: "glyphs", sizes },
];
const additionalEngines: AssetEngine[] = [
  { id: "pixelbolt", version: PIXELBOLT_ENGINE + "+agent-collection.1", capabilities: () => collections,
    supports: spec => collections.some(item => matches(spec, item)) &&
      !spec.animation && !spec.variant.frameEdit && !spec.variant.outfit && !spec.variant.effectStage &&
      (spec.production === "glyphs" ? requestedGlyphs(spec).length > 0 : !spec.glyphs),
    estimate: () => ({ modelRuns: 1, outputBytes: 128 * 1024 }),
    prepare: planCollection, generate: renderAgentCollection, inspect: agentArtEngine.inspect },
  { id: "pixelbolt", version: `${PIXELBOLT_ENGINE}+agent-autotile.2`, capabilities: () => [autotileCapability],
    supports: spec => matches(spec, autotileCapability), estimate: () => ({ modelRuns: 1, outputBytes: 96 * 1024 }),
    prepare: planAgentAutotile, generate: renderAgentAutotile, inspect: agentArtEngine.inspect },
  { id: "tilemap", version: "agent-layout/1", capabilities: () => [mapCapability],
    supports: spec => matches(spec, mapCapability) && Boolean(spec.layout), estimate: () => ({ modelRuns: 1, outputBytes: 260 * 1024 }),
    validateInputs: validateMapInputs, prepare: planAgentMap, generate: renderAgentMap, inspect: agentArtEngine.inspect },
  { id: "openbone", version: "0.4.17+agent-rig.1", capabilities: () => [rigCapability],
    supports: spec => matches(spec, rigCapability) && Boolean(spec.variant.action && spec.variant.direction) && !spec.variant.outfit,
    estimate: () => ({ modelRuns: 1, outputBytes: 160 * 1024 }), prepare: planAgentRig, generate: (recipe, spec) => renderAgentRig(recipe, spec), inspect: agentArtEngine.inspect },
];
const adaptiveAnimationEngine: AssetEngine = {
  ...agentArtEngine,
  version: PIXELBOLT_ENGINE + "+agent-art.2",
  capabilities: () => capabilities.filter(capability => capability.form === "clip"),
  supports: spec => spec.form === "clip" && agentArtEngine.supports(spec),
  estimate: spec => ({
    modelRuns: spec.variant.effectStage === "sequence" ? 0 : 1,
    outputBytes: Math.max(
      (spec.variant.effectStage === "sequence" ? 256 : spec.size >= 128 ? 224 : spec.size >= 64 ? 128 : 80) * 1024,
      Math.ceil((spec.frameCount ?? 0) * spec.size * spec.size / 2),
    ),
  }),
};
const originalRigEngine = additionalEngines.find(engine => engine.id === "openbone")!;
const visualStillEngine: AssetEngine = {
  ...agentArtEngine, version: PIXELBOLT_ENGINE + "+agent-art.3",
  capabilities: () => capabilities.filter(item => item.form === "still" && item.production !== "button" && item.production !== "chest"),
  supports: spec => spec.form === "still" && spec.production !== "button" && spec.production !== "chest" && agentArtEngine.supports(spec),
  prepare: (spec, context) => planArt(spec, context, "visual"),
};
const engines = [identityEngine, adaptiveAnimationEngine, visualStillEngine, ...additionalEngines.map(engine =>
  engine === originalRigEngine ? { ...engine, version: "0.4.17+agent-rig.2" } : engine), agentArtEngine];

export function engineCapabilities(production: "agent" | "image" = "agent", includeLocal = true, preference?: PixelEnginePreference) {
  const selected = production === "image" ? [imageAssetEngine]
    : includeLocal && asepriteAvailability().available ? [...engines, asepriteEngine] : engines;
  return selected.flatMap(engine => engine.capabilities()
    .filter(capability => production === "image" || !preference ||
      (dedicatedDelivery(capability) ? engine.id !== "aseprite" : engine.id === (preference === "auto" ? "pixelbolt" : preference)))
    .filter(capability => engine !== agentArtEngine || (capability.form !== "clip" &&
      (capability.form !== "still" || capability.production === "button" || capability.production === "chest")))
    .map(capability => ({ id: engine.id, version: engine.version, ...capability })));
}

export function requestedPixelEngine(spec: AssetSpec, preference: PixelEnginePreference = "auto") {
  return preference === "auto" || dedicatedDelivery(spec) ? undefined : preference;
}

export function routeEngine(spec: AssetSpec, preference?: PixelEnginePreference, asepriteReady = false, reviewer?: AsepriteReviewSettings): EngineChoice | null {
  const requested = requestedPixelEngine(spec, preference);
  if(spec.character){
    if(requested==="aseprite"||!identityEngine.supports(spec))return null;
    return {id:identityEngine.id,version:identityEngine.version,reason:"agent_authored_geometry",...identityEngine.estimate(spec)};
  }
  const engine = requested === "aseprite"
    ? asepriteReady && asepriteEngine.supports(spec) ? (reviewer ? asepriteReviewedEngine : asepriteEngine) : undefined
    : engines.find(engine => (!requested || engine.id === requested) && engine.supports(spec));
  return engine ? { id: engine.id, version: engine.version, reason: "agent_authored_geometry", ...engine.estimate(spec),
    ...(engine === asepriteReviewedEngine && { configurationHash: canonicalDigest(reviewer) }) } : null;
}

export function engineCandidates(spec: AssetSpec, preference?: PixelEnginePreference, asepriteReady?: boolean, reviewer?: AsepriteReviewSettings): EngineChoice[] {
  const choice = routeEngine(spec, preference, asepriteReady, reviewer);
  return choice ? [choice] : [];
}

export function lockedEngine(choice: EngineChoice, spec: AssetSpec): AssetEngine | undefined {
  if(spec.character)return choice.id===identityEngine.id&&choice.version===identityEngine.version&&identityEngine.supports(spec)&&choice.modelRuns===identityEngine.estimate(spec).modelRuns?identityEngine:undefined;
  if (choice.visualCheck) {
    const { visualCheck, ...snapshot } = choice;
    if (visualCheck.version !== "visual/1" || choice.version !== visualCheck.baseVersion + "+look.1" ||
        !choice.configurationHash || spec.profile !== "prop" || (!choice.stillArt && !choice.motionArt)) return;
    const base = lockedEngine({ ...snapshot, version: visualCheck.baseVersion }, spec);
    if (!base || base.estimate(spec).modelRuns !== 1 || choice.modelRuns !== 1 + Number(visualCheck.mode === "codex")) return;
    return reviewingEngine(base, choice);
  }
  const candidates = choice.id === imageAssetEngine.id ? [imageAssetEngine, legacyImageAssetEngine] :
    [...engines, originalRigEngine, asepriteEngine, asepriteLegacyEngine, asepriteReviewedEngine, ...previousGeometryEngines];
  if (choice.motionArt) {
    const base = candidates.find(e => e.id === choice.id && e.version === choice.motionArt!.baseVersion);
    if (!base || choice.stillArt || !["pixelbolt","aseprite"].includes(base.id)) return;
    const next = directedEngine(base, choice.motionArt);
    return next.version === choice.version && next.supports(spec) ? next : undefined;
  }
  if (choice.stillArt) {
    const original = candidates.find(e => e.id === choice.id && e.version === choice.stillArt!.baseVersion);
    if (!original || !["aseprite", "pixelbolt"].includes(original.id) ||
        !StillArtVersion.safeParse(choice.stillArt.version).success) return;
    const next = stillEngine(original, choice.stillArt);
    return next.version === choice.version && next.supports(spec) ? next : undefined;
  }
  return candidates.find(engine => choice.id === engine.id && choice.version === engine.version && engine.supports(spec));
}

import { PIXELBOLT_ENGINE, renderSpritePlan, type Graphic } from "./pixelbolt";
import { planSprite } from "./pi-planner";
import { drawingIssue, planArt, planChest, renderArt, renderChest } from "./pixelbolt-art";
import { planAgentAutotile, renderAgentAutotile } from "./agent-autotile";
import { planMaterial, renderCollection, supportsGlyphs } from "./pixelbolt-collections";
import type { AssetSpec, EffectStage, EngineChoice, SlotOutput } from "@/contracts/asset-plan";
import type { PropBrief } from "@/contracts/static-prop";
import { SpritePlan } from "@/contracts/sprite-plan";
import type { Palette } from "@/contracts/style";
import { ppaeEngine } from "./ppae";
import { planAgentRig, renderAgentRig } from "./agent-rig";
import { spritekilnEngine } from "./spritekiln";
import { pixelfxEngine } from "./pixelfx";
import { MapObjectPayload } from "@/contracts/world";
import { planAgentMap, renderAgentMap } from "./agent-map";

export type PrepareContext = { dataDir: string; locale: PropBrief["locale"]; signal: AbortSignal; dependencies: (SlotOutput & { slotId: string })[];
  readDependencyMetadata?: (slotId: string) => Promise<unknown>; readPreviousMetadata?: () => Promise<unknown> };
export type RenderContext = { workDir: string; signal: AbortSignal; dependencies: readonly (SlotOutput & { slotId: string })[];
  readDependency: (slotId: string, format: "png" | "json") => Promise<Uint8Array>;
  readPreviousMetadata?: () => Promise<Uint8Array> };
type Capability = { profile: AssetSpec["profile"]; form: AssetSpec["form"]; sizes: readonly number[]; production?: AssetSpec["production"];
  archetypes?: readonly string[]; directions?: readonly string[]; actions?: readonly string[];
  expressions?: readonly string[]; seasons?: readonly string[]; growth?: readonly string[];
  stages?: readonly EffectStage[]; elements?: readonly string[]; loops?: boolean };

export interface AssetEngine {
  id: string;
  version: string;
  capabilities(): Capability[];
  supports(spec: AssetSpec): boolean;
  estimate(spec: AssetSpec): Pick<EngineChoice, "modelRuns" | "outputBytes">;
  prepare(spec: AssetSpec, context: PrepareContext): Promise<unknown>;
  generate(recipe: unknown, spec: AssetSpec, context: RenderContext): Graphic | Promise<Graphic>;
  inspect(output: Graphic): { foreground: number; paletteColors: number };
}

function enginePalette(spec: AssetSpec): Palette {
  return { name: "compiled", policy: spec.palette.policy, colors: spec.palette.colors.map((hex, index) => ({ hex, index })) };
}

const pixelbolt: AssetEngine = {
  id: "pixelbolt",
  version: PIXELBOLT_ENGINE,
  capabilities: () => [{ profile: "prop", form: "still", sizes: [16, 32] }],
  supports: (spec) => !spec.production && spec.profile === "prop" && spec.form === "still" && [16, 32].includes(spec.size),
  estimate: () => ({ modelRuns: 1, outputBytes: 8192 }),
  async prepare(spec, context) {
    const prompt = [spec.description, `Asset: ${spec.name}. Variant: ${spec.variant.label}.`,
      spec.variant.color && `Primary color ${spec.variant.color}.`,
      context.dependencies.length > 0 && `Related assets: ${context.dependencies.map(item => item.title).join(", ")}.`,
    ].filter(Boolean).join(" ");
    const result = await planSprite({ prompt, locale: context.locale }, enginePalette(spec), context.dataDir, {
      size: spec.size, signal: context.signal,
    });
    return result.spec;
  },
  generate: (recipe, spec) => renderSpritePlan(SpritePlan.parse(recipe), enginePalette(spec)),
  inspect: (output) => ({ foreground: output.foreground, paletteColors: output.paletteColors }),
};

const artCapabilities: Capability[] = [
  { profile: "prop", form: "still", production: "chest", sizes: [16, 32, 64] },
  { profile: "prop", form: "still", production: "equipment", sizes: [16, 32, 64] },
  { profile: "prop", form: "still", production: "vehicle-part", sizes: [16, 32, 64] },
  { profile: "prop", form: "still", production: "icon", sizes: [16, 32, 64] },
  { profile: "ui", form: "still", production: "icon", sizes: [16, 32, 64] },
  { profile: "tile", form: "tile", production: "decal", sizes: [16, 32, 64] },
  { profile: "environment", form: "still", production: "decal", sizes: [16, 32, 64] },
];

const pixelboltArt: AssetEngine = {
  id: pixelbolt.id,
  version: `${PIXELBOLT_ENGINE}+art.1`,
  capabilities: () => artCapabilities,
  supports: spec => artCapabilities.some(capability => capability.profile === spec.profile && capability.form === spec.form
    && capability.production === spec.production && capability.sizes.includes(spec.size))
    && (spec.production !== "chest" || spec.variant.state === "open" || spec.variant.state === "closed"),
  estimate: () => ({ modelRuns: 1, outputBytes: 32 * 1024 }),
  prepare: (spec, context) => spec.production === "chest" ? planChest(spec, context) : planArt(spec, context),
  generate: (recipe, spec) => spec.production === "chest" ? renderChest(recipe, spec) : renderArt(recipe, spec),
  inspect: pixelbolt.inspect,
};

const collectionCapabilities: Capability[] = [
  { profile: "ui", form: "still", production: "button", sizes: [16, 32, 64] },
  { profile: "ui", form: "still", production: "glyphs", sizes: [16, 32, 64] },
  { profile: "tile", form: "tile", production: "fence", sizes: [16, 32, 64] },
  { profile: "environment", form: "still", production: "background", sizes: [16, 32, 64] },
  { profile: "environment", form: "clip", production: "water-loop", sizes: [16, 32, 64] },
];

const pixelboltCollections: AssetEngine = {
  id: pixelbolt.id,
  version: `${PIXELBOLT_ENGINE}+collection.1`,
  capabilities: () => collectionCapabilities,
  supports: spec => collectionCapabilities.some(capability => capability.profile === spec.profile && capability.form === spec.form
    && capability.production === spec.production && capability.sizes.includes(spec.size))
    && (spec.production !== "glyphs" || supportsGlyphs(spec))
    && (spec.production !== "button" || ["normal", "hover", "disabled"].some(state => state === spec.variant.state)),
  estimate: () => ({ modelRuns: 1, outputBytes: 128 * 1024 }),
  prepare: planMaterial,
  generate: renderCollection,
  inspect: pixelbolt.inspect,
};

const autotileCapability: Capability = { profile: "tile", form: "tile", production: "autotile", sizes: [16, 32, 64] };
const agentAutotile: AssetEngine = { id: "pixelbolt", version: `${PIXELBOLT_ENGINE}+agent-autotile.2`, capabilities: () => [autotileCapability],
    supports: spec => spec.profile === autotileCapability.profile && spec.form === autotileCapability.form &&
      spec.production === autotileCapability.production && autotileCapability.sizes.includes(spec.size), estimate: () => ({ modelRuns: 1, outputBytes: 96 * 1024 }),
    prepare: planAgentAutotile, generate: renderAgentAutotile, inspect: pixelbolt.inspect };

const mapCapability: Capability = { profile: "map", form: "layout", production: "farm-map", sizes: [16] };
const agentMap: AssetEngine = { id: "tilemap", version: "agent-layout/1", capabilities: () => [mapCapability],
    supports: spec => spec.profile === mapCapability.profile && spec.form === mapCapability.form &&
      spec.production === mapCapability.production && mapCapability.sizes.includes(spec.size) && Boolean(spec.layout), estimate: () => ({ modelRuns: 1, outputBytes: 260 * 1024 }),
    prepare: planAgentMap, generate: renderAgentMap, inspect: pixelbolt.inspect };

const mapObjectCapability: Capability = { profile: "environment", form: "still", production: "map-object", sizes: [16, 32, 64] };
const agentMapObject: AssetEngine = {
  id: "pixelbolt",
  version: `${PIXELBOLT_ENGINE}+agent-art.1`,
  capabilities: () => [mapObjectCapability],
  supports: spec => spec.profile === mapObjectCapability.profile && spec.form === mapObjectCapability.form &&
    spec.production === mapObjectCapability.production && mapObjectCapability.sizes.includes(spec.size),
  estimate: () => ({ modelRuns: 1, outputBytes: 32 * 1024 }),
  prepare: (spec, context) => planArt(spec, context, true),
  generate(recipe, spec) {
    const drawing = recipe as { drawing?: unknown; draftsReviewed?: number } | null;
    if (!drawing?.drawing || ![1, 2].includes(drawing.draftsReviewed ?? 0)) throw drawingIssue("missing_agent_art_geometry");
    const image = renderArt(drawing, spec);
    const span = Math.ceil(spec.size / 16);
    const payload = MapObjectPayload.parse({ projection: "top_down", fileId: "prop", rect: [0, 0, spec.size, spec.size],
      logicalSize: [spec.size, spec.size], supportPoint: image.pivot, footprintCells: [span, span], collision: [], occlusionAboveY: null });
    return { ...image, metadata: { ...image.metadata, source: "agent-authored-geometry", mapObject: payload }, catalog: { family: "map", kind: "object", payload } };
  },
  inspect: pixelbolt.inspect,
};

const rigCapability: Capability = { profile: "character", form: "clip", production: "openbone", sizes: [32, 64] };
const agentRig: AssetEngine = { id: "openbone", version: "0.4.17+agent-rig.1", capabilities: () => [rigCapability],
    supports: spec => spec.profile === rigCapability.profile && spec.form === rigCapability.form &&
      spec.production === rigCapability.production && rigCapability.sizes.includes(spec.size) && Boolean(spec.variant.action && spec.variant.direction) && !spec.variant.outfit,
    estimate: () => ({ modelRuns: 1, outputBytes: 160 * 1024 }), prepare: planAgentRig, generate: renderAgentRig, inspect: pixelbolt.inspect };

const engines: readonly AssetEngine[] = [agentRig, agentAutotile, agentMap, agentMapObject, pixelbolt, pixelboltArt, pixelboltCollections, ppaeEngine, spritekilnEngine,
  pixelfxEngine];

export function engineCapabilities() {
  return engines.flatMap(engine => engine.capabilities().map(capability => ({ id: engine.id, version: engine.version, ...capability })));
}

export function engineCandidates(spec: AssetSpec): EngineChoice[] {
  const candidates = engines.filter(engine => engine.supports(spec)).map(engine => ({
    id: engine.id, version: engine.version, reason: "validated_profile_and_size", ...engine.estimate(spec),
  }));
  candidates.sort((a, b) => a.modelRuns - b.modelRuns || a.outputBytes - b.outputBytes || a.id.localeCompare(b.id));
  return candidates;
}

export function routeEngine(spec: AssetSpec): EngineChoice | null {
  return engineCandidates(spec)[0] ?? null;
}

export function lockedEngine(choice: EngineChoice, spec: AssetSpec) {
  return engines.find(engine => engine.id === choice.id && engine.version === choice.version && engine.supports(spec));
}

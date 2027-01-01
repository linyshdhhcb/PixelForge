import { z } from "zod";
import { HexColor, Id, Sha256Hex, Slug } from "./common";
import { PROP_LOCALES } from "./static-prop";
import { FarmLayout } from "./farm-layout";
import { VOXEL_SLOT_BYTES } from "./voxel";

export const AssetProfileId = z.enum(["prop", "character", "environment", "tile", "effect", "ui", "map", "other"]);
// Retain the historical SpriteKiln production value for existing asset plans.
export const ProductionType = z.enum(["chest", "equipment", "vehicle-part", "icon", "decal", "button", "glyphs", "autotile", "fence", "background", "water-loop",
  "npc", "creature", "portrait", "tree", "crop", "building", "interior", "furniture", "terrain-texture", "spritekiln", "openbone",
  "skill-effect", "hit-effect", "particle-effect", "weather-effect", "farm-map", "farm-shore", "map-cottage", "map-tree", "map-object", "voxel-static"]);
export type ProductionType = z.infer<typeof ProductionType>;
export const ProductionState = z.enum(["open", "closed", "normal", "hover", "disabled"]);
export const Season = z.enum(["spring", "summer", "autumn", "winter"]);
export const GrowthStage = z.enum(["seed", "sprout", "growing", "mature", "withered"]);
export const PortraitExpression = z.enum(["neutral", "happy", "surprised"]);
export const Outfit = z.enum(["cloth_tunic", "leather_vest", "iron_plate"]);
export const PlanDirection = z.enum(["N", "E", "S", "W", "NE", "SE", "SW", "NW"]);
export const EffectStage = z.enum(["charge", "release", "sustain", "impact", "dissipate"]);
export type EffectStage = z.infer<typeof EffectStage>;
export const EffectLook = z.strictObject({
  element: z.enum(["ice", "fire", "arcane"]),
  shape: z.enum(["burst", "pillar", "sparks", "wisps", "snow", "shield", "explosion"]).optional(),
  intensity: z.enum(["low", "medium", "high"]).optional(),
});
export type EffectLook = z.infer<typeof EffectLook>;
const Key = Slug.max(32);
const Subset = z.array(HexColor).min(2).max(12);
const AssetAnimation = z.strictObject({
  playback: z.enum(["once", "loop"]),
  beats: z.array(z.string().trim().min(1).max(80)).min(2).max(16).optional(),
});
const FrameEdit = z.strictObject({
  index: z.int().min(0).max(6),
  durationMs: z.int().min(40).max(600),
  handOffset: z.tuple([z.int().min(-2).max(2), z.int().min(-2).max(2)]).optional(),
});
const Variant = z.strictObject({
  key: Key,
  label: z.string().trim().min(1).max(60),
  color: HexColor.optional(),
  state: ProductionState.optional(),
  season: Season.optional(),
  growth: GrowthStage.optional(),
  expression: PortraitExpression.optional(),
  outfit: z.union([Outfit, z.literal("palette_swap")]).optional(),
  direction: PlanDirection.optional(),
  action: Key.optional(),
  frameDurationMs: z.number().int().min(40).max(600).optional(),
  playback: z.enum(["once", "loop"]).optional(),
  frameEdit: FrameEdit.optional(),
  effectStage: EffectStage.optional(),
  stageDurationMs: z.number().int().min(120).max(4800).optional(),
  requirement: z.enum(["required", "optional", "excluded"]).default("required"),
});

export const AssetRequest = z.strictObject({
  key: Key, name: z.string().trim().min(1).max(80), profile: AssetProfileId,
  production: ProductionType.optional(),
  archetype: Key.optional(),
  seed: z.number().int().min(0).max(0xffffffff).optional(),
  color: HexColor.optional(),
  description: z.string().trim().min(1).max(300), size: z.number().int().min(1).max(1024).optional(),
  glyphs: z.string().min(1).max(48).optional(),
  effect: EffectLook.optional(),
  unit: z.string().trim().min(1).max(64).optional(),
  frameCount: z.int().positive().optional(),
  animation: AssetAnimation.optional(),
  layout: FarmLayout.optional(),
  variants: z.array(Variant).max(24).default([]),
  directions: z.array(PlanDirection).max(8).default([]),
  actions: z.array(Key).max(8).default([]),
  dependsOn: z.array(Key).max(5).default([]),
  palette: Subset.optional(),
});
export const ASSETS_PER_PLANNING_CALL = 8;
export const AssetIntent = z.strictObject({
  summary: z.string().trim().min(1).max(240),
  assets: z.array(AssetRequest).min(1).max(ASSETS_PER_PLANNING_CALL),
  questions: z.array(z.string().trim().min(1).max(200)).max(5).default([]),
});
// The ordinary director cannot select the opt-in 3D delivery from its tool schema.
const ordinaryAsset = AssetRequest.extend({ production: ProductionType.exclude(["voxel-static"]).optional() });
export const OrdinaryAssetIntent = AssetIntent.extend({ assets: z.array(ordinaryAsset).min(1).max(ASSETS_PER_PLANNING_CALL) });
export const PROJECT_VARIANT_LIMIT = 384;
export const PROJECT_ASSET_LIMIT = 192;
export const ProjectAssetIntent = AssetIntent.extend({ assets: z.array(AssetRequest).min(1).max(PROJECT_ASSET_LIMIT) });
const Budget = z.strictObject({
  maxModelRuns: z.number().int().min(0).max(24).default(8),
  maxVariants: z.number().int().min(1).max(24).default(16),
  maxOutputBytes: z.number().int().min(1024).max(16 * 1024 * 1024).optional(),
});
export const VoxelRequest = z.strictObject({
  grid: z.union([z.literal(32), z.literal(48)]),
  cellPx: z.union([z.literal(64), z.literal(128)]),
});
export type VoxelRequest = z.infer<typeof VoxelRequest>;
export const PixelEnginePreference = z.enum(["auto", "pixelbolt", "aseprite"]);
export type PixelEnginePreference = z.infer<typeof PixelEnginePreference>;
export const PlanBriefFields = z.strictObject({
  characterPreset: z.enum(["idle-four","combat-four","idle-eight"]).optional(),
  voxel: VoxelRequest.optional(),
  prompt: z.string().trim().min(1), locale: z.enum(PROP_LOCALES),
  budget: Budget.default({ maxModelRuns: 8, maxVariants: 16 }),
  palette: Subset.optional(),
  previousPlanId: Id.optional(),
  productionMode: z.enum(["agent", "image"]).optional(),
});
// Keep an explicit low limit distinguishable from an omitted one, including partial budgets.
function withOutputBudget<T extends z.infer<typeof PlanBriefFields>>(brief: T) {
  const maxOutputBytes = brief.budget.maxOutputBytes ?? (brief.voxel ? VOXEL_SLOT_BYTES : 1024 * 1024);
  return { ...brief, budget: { ...brief.budget, maxOutputBytes } };
}
export const PlanBrief = PlanBriefFields.transform(withOutputBudget);
export const AssetPlanFields = PlanBriefFields.extend({ intent: ProjectAssetIntent.optional() });
export const AssetPlanInput = AssetPlanFields.transform(withOutputBudget);
export const PlanSubmission = z.strictObject({
  planId: Id, digest: Sha256Hex, slotIds: z.array(Id).min(1).max(24),
  modelRuns: z.number().int().min(0).max(24).optional(),
});

export type AssetProfileId = z.infer<typeof AssetProfileId>;
export type AssetRequest = z.infer<typeof AssetRequest>;
export type AssetIntent = z.infer<typeof AssetIntent>;
export type PlanBrief = z.infer<typeof PlanBrief>;
export type PlanSubmission = z.infer<typeof PlanSubmission>;
export type ProductionBudget = PlanBrief["budget"];

export type PlanBlocker =
  | "planning_incomplete" | "capability_unavailable" | "unsupported_size" | "unsupported_dimensions" | "style_conflict" | "dependency_unavailable";
export type StyleSnapshot={
  advisoryAlpha?:boolean;
  version:"style-guide/1";digest:string;references:string[];
  locks?: import("./style").StyleLock[];
  detailDensity?: import("./style").StylePayload["detailDensity"];
  lighting:import("./style").StylePayload["lighting"];camera:import("./style").StylePayload["camera"];
  scale:import("./style").StylePayload["scale"];outline:import("./style").StylePayload["outline"];
  transparency:"binary"|"partial"; rules:string[];materials:string[];
  sources:NonNullable<import("./style").StylePayload["guide"]>["sources"];
  drawing?:{version:"surface/1"|"surface/2";direction:string;ramps:{role:string;tones:string[]}[]};
  paletteOrigin:"project"|"pack"|"asset";colorIndices:number[];exceptionRules:string[];
};
export interface CharacterLink {
  version: "identity/1";
  namespace: string;
  turns?: z.infer<typeof PlanDirection>[];
  role: "identity" | "view" | "action" | "wardrobe";
  parent?: string;
  costume?: string;
  dye?: "garment/2";
}
export interface AssetSpec {
  voxel?: { grid: 32 | 48; camera: "voxel-camera/1"; cellsPerMeter: 16; recipe: "voxel-recipe/1" | "voxel-recipe/2" | "voxel-recipe/3"; mesh: "voxel-mesh/1" };
  character?: CharacterLink;
  styleGuide?:StyleSnapshot;
  effectTimeline?:{version:"one-shot/1";end:"dissolve"|"hold"|"free"};
  key: string;
  name: string;
  profile: AssetProfileId;
  production?: ProductionType;
  archetype?: string;
  seed?: number;
  color?: string;
  form: "still" | "clip" | "tile" | "layout";
  description: string;
  unit?: string;
  frameCount?: number;
  animation?: z.infer<typeof AssetAnimation>;
  glyphs?: string;
  effect?: EffectLook;
  layout?: FarmLayout;
  size: number;
  palette: { policy: "guided" | "strict"; colors: string[] };
  variant: { key: string; label: string; color?: string; direction?: string; action?: string; state?: z.infer<typeof ProductionState>;
    season?: z.infer<typeof Season>; growth?: z.infer<typeof GrowthStage>; expression?: z.infer<typeof PortraitExpression>;
    outfit?: z.infer<typeof Outfit> | 'palette_swap'; frameDurationMs?: number; frameEdit?: z.infer<typeof FrameEdit>;
    playback?: "once" | "loop";
    effectStage?: EffectStage | "sequence"; stageDurationMs?: number };
}
export const StillArtVersion = z.enum(["still-art/1", "still-art/2", "still-art/3", "still-art/4", "still-art/5"]);
export interface StillArtSnapshot {
  version: z.infer<typeof StillArtVersion>;
  baseVersion: string;
  styleDigest: string;
  lightFrom: import("./projection").Direction;
  references: string[];
  referencePack?: string;
}
export interface EngineChoice {
  visualCheck?: { version: "visual/1"; baseVersion: string; mode: "codex" | "technical" };
  stillArt?: StillArtSnapshot;
  motionArt?: { version: "motion/1"; baseVersion: string; playback: "once" | "loop" };
  id: string;
  version: string;
  reason: string;
  configurationHash?: string;
  modelRuns: number;
  outputBytes: number;
}
export interface PlanSlot {
  id: string;
  spec: AssetSpec;
  requirement: "required" | "optional" | "excluded";
  dependencies: string[];
  engine: EngineChoice | null;
  engineCandidates?: EngineChoice[];
  requestedPixelEngine?: Exclude<PixelEnginePreference, "auto">;
  blockedBy: PlanBlocker[];
  digest: string;
}
export interface PlanIR {
  version: 1;
  compilerVersion: string;
  styleRevisionId: string;
  styleDigest: string;
  planningSkills?: readonly { id: string; version: number }[];
  projectScope?: { assetCount: number; requiredVariants: number; planningGroups: number };
  budget: ProductionBudget;
  intent: AssetIntent;
  slots: PlanSlot[];
  digest: string;
}
export type ReviewSummary = {
  status: "applied" | "kept" | "unavailable" | "interrupted";
  reason: string; elapsedMs: number;
  defect?: string; frame?: number; endFrame?: number; part?: string;
};
export interface SlotOutput {
  modelFiles?: Array<{ format: import("./voxel").VoxelModelFormat; fileId: string; sha256: string; bytes: number }>;
  visualReview?: ReviewSummary;
  assetId: string;
  revisionId: string;
  fileId: string;
  sha256: string;
  bytes: number;
  width: number;
  height: number;
  title: string;
  metadataFileId?: string;
  metadataSha256?: string;
  metadataBytes?: number;
  preview?: AssetPreview;
  auxiliary?: Array<{ key: "atlas" | "layers"; fileId: string; sha256: string; bytes: number; width: number; height: number }>;
  sourceFiles?: Array<{ format: "aseprite"; fileId: string; sha256: string; bytes: number }>;
}

export type TimelineStage = EffectStage | `stage-${string}`;
export interface PreviewFrame {
  events?: string[];
  name: string;
  rect: [number, number, number, number];
  durationMs?: number;
}

export interface AssetPreview {
  kind: "tiles" | "layers" | "animation";
  frames: PreviewFrame[];
  playback?: "loop" | "once";
  stages?: Array<{ stage: TimelineStage; label?: string; firstFrame: number; frameCount: number; durationMs: number }>;
}

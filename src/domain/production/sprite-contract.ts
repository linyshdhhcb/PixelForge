import type { AssetProfileId, AssetSpec, ProductionType } from "@/contracts/asset-plan";

// A production value selects a delivery convention, never an object name.
// New subjects use the base row (no production) and a free-form art brief.
type SpriteKind = Pick<AssetSpec, "profile" | "production" | "form">;
const spriteProfiles = ["prop", "environment", "ui", "character", "other"] as const;
type SpriteProfile = typeof spriteProfiles[number];

const conventions = {
  prop: ["equipment", "vehicle-part", "icon"],
  environment: ["tree", "crop", "building", "interior", "furniture", "decal"],
  ui: ["icon"],
  character: ["npc", "creature", "portrait"],
  other: [],
} satisfies Record<SpriteProfile, ProductionType[]>;

export function isSpriteProfile(profile: AssetProfileId): profile is SpriteProfile {
  return spriteProfiles.some(value => value === profile);
}

export function spriteCapabilities(sizes: readonly number[]) {
  const rows: (SpriteKind & { sizes: readonly number[]; loops?: boolean })[] = [];
  for (const profile of spriteProfiles) {
    for (const production of [undefined, ...conventions[profile]]) {
      rows.push({ profile, production, sizes, form: "still" }, { profile, production, sizes, form: "clip", loops: true });
    }
  }
  // Animated objects have their own motion. Static state sets share one recipe.
  rows.push({ profile: "prop", production: "chest", sizes, form: "clip", loops: true },
    { profile: "ui", production: "button", sizes, form: "clip", loops: true },
    { profile: "environment", production: "water-loop", sizes, form: "clip", loops: true });
  return rows;
}

export function dedicatedDelivery(spec: SpriteKind) {
  return !isSpriteProfile(spec.profile) || spec.form === "layout" || spec.form === "tile" ||
    spec.production === "voxel-static" || spec.production === "openbone" || spec.production === "map-object" || spec.production === "glyphs" ||
    spec.production === "background" || (spec.form === "still" && (spec.production === "chest" || spec.production === "button"));
}

export function validSpriteVariant(spec: AssetSpec) {
  const { variant } = spec;
  if (spec.character || variant.outfit || variant.frameEdit || variant.effectStage || spec.effect || spec.layout || spec.glyphs) return false;
  if (spec.profile === "character" && spec.production !== "portrait") {
    return Boolean((spec.form === "still" && variant.expression) || (variant.action && variant.direction));
  }
  return spec.form === "still" ? !spec.animation : Boolean(spec.animation || spec.production === "water-loop");
}

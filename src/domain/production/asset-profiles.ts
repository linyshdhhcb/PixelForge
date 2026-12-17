import type { AssetProfileId, AssetSpec } from "@/contracts/asset-plan";

export const PROFILE_VERSION = "profiles/2";
export interface AssetProfile {
  form: AssetSpec["form"];
  workerSizes: readonly number[];
  defaultSize: number;
  skill: string;
  guidance: string;
}

export const assetProfiles: Record<AssetProfileId, AssetProfile> = {
  prop: { form: "still", workerSizes: [16, 32, 64], defaultSize: 32, skill: "prop-design/1",
    guidance: "Describe a readable silhouette, facing and required colorways. Keep equivalent colorways under one asset." },
  character: { form: "clip", workerSizes: [16, 32, 64], defaultSize: 32, skill: "character-motion/1",
    guidance: "Preserve identity across actions and facings. Encode facing and action separately." },
  environment: { form: "still", workerSizes: [16, 32, 64], defaultSize: 32, skill: "environment-sprites/1",
    guidance: "Capture the footprint, viewpoint and season in the brief when relevant." },
  tile: { form: "tile", workerSizes: [16, 32, 64], defaultSize: 32, skill: "terrain-tiles/1",
    guidance: "Capture grid size and edge transitions. Keep tiles separate from the assembled map." },
  effect: { form: "clip", workerSizes: [16, 32, 64, 128], defaultSize: 32, skill: "effect-stages/1",
    guidance: "Capture the source, timing, lifetime and any distinct start, loop or end stages." },
  ui: { form: "still", workerSizes: [16, 32, 64], defaultSize: 32, skill: "interface-art/1",
    guidance: "Keep function, state variants and visual requirements explicit." },
  map: { form: "layout", workerSizes: [16, 32, 64], defaultSize: 32, skill: "map-layout/1",
    guidance: "Capture topology, grid and constraints. Include actual dependencies on referenced tiles." },
  other: { form: "still", workerSizes: [16, 32, 64], defaultSize: 32, skill: "standalone-sprite/1",
    guidance: "Use for an original transparent sprite or animation outside the named categories. Describe its form, view, material, function and motion." },
};

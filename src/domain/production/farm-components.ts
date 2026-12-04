import { type AssetIntent, type AssetRequest } from "@/contracts/asset-plan";
import { FarmLayout } from "@/contracts/farm-layout";

const defaults = [
  { production: "farm-shore", profile: "tile", size: 16, name: "Grass and water shoreline", zh: "草地与水岸" },
  { production: "map-cottage", profile: "environment", size: 64, name: "Farm cottage", zh: "农舍", archetype: "village_cottage_01" },
  { production: "map-tree", profile: "environment", size: 32, name: "Summer oak", zh: "夏季橡树", archetype: "oak" },
] as const;

export function farmAssets(intent: AssetIntent, zh: boolean): AssetIntent {
  if (!intent.assets.some(asset => asset.production === "farm-map" && asset.profile === "map")) return intent;
  const known = new Map(intent.assets.map(asset => [asset.key, asset]));
  const extra: AssetRequest[] = [];
  const components = new Set<string>();
  const assets = intent.assets.map(asset => {
    if (asset.production !== "farm-map" || asset.profile !== "map") return asset;
    const linked = defaults.map(({ production, profile, size, name, zh: local, ...preset }) => {
      const compatible = (part: AssetRequest | undefined) => part?.production === production && part.profile === profile &&
        (part.size === undefined || part.size === size);
      const requested = intent.assets.filter(compatible);
      const chosen = asset.dependsOn.find(key => compatible(known.get(key))) ?? (requested.length === 1 ? requested[0]!.key : undefined);
      if (chosen) {
        components.add(chosen);
        return chosen;
      }
      const prefix = `${asset.key.slice(0, 17)}-${production}`;
      let key = prefix, index = 2;
      while (known.has(key)) key = `${prefix.slice(0, 28)}-${index++}`;
      const part: AssetRequest = { key, production, profile, size, ...preset, name: zh ? local : name,
        description: zh ? local : name, variants: [], directions: [], actions: [], dependsOn: [], palette: asset.palette };
      known.set(key, part);
      extra.push(part);
      return key;
    });
    return { ...asset, layout: FarmLayout.parse(asset.layout ?? {}), dependsOn: [...new Set([...asset.dependsOn, ...linked])] };
  });
  const normalized = assets.map(asset => {
    const required = asset.variants.filter(variant => variant.requirement === "required");
    if (!components.has(asset.key) || required.length < 2) return asset;
    const selected = required.find(variant => asset.production === "map-tree" ? variant.season === "summer" : variant.key === "default")
      ?? required[0]!;
    return { ...asset, variants: asset.variants.map(variant => variant.requirement === "required" && variant.key !== selected.key
      ? { ...variant, requirement: "optional" as const } : variant) };
  });
  return { ...intent, assets: [...normalized, ...extra] };
}

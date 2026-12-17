import type { AssetSpec } from "@/contracts/asset-plan";

/** Resolve the effective playback after the compiler has removed fields ignored by native clip routes. */
export function clipPlayback(spec: Pick<AssetSpec, "animation" | "profile" | "production" | "variant">): "loop" | "once" {
  if (spec.animation) return spec.variant.playback ?? spec.animation.playback;
  if (spec.profile === "character") return spec.variant.playback ?? "loop";
  return spec.variant.effectStage === "sustain" || spec.production === "water-loop" ? "loop" : "once";
}

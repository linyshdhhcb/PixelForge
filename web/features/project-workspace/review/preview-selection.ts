import type { Variant } from "../types";

export function preferredPreview<T extends Variant>(variants: readonly T[]): T | undefined {
  const first = variants.find(item => item.artifact) ?? variants[0];
  if (!first?.slot.spec.variant.effectStage || first.slot.spec.variant.effectStage === "sequence") return first;
  return variants.find(item => item.planId === first.planId && item.slot.spec.key === first.slot.spec.key &&
    item.slot.spec.variant.effectStage === "sequence" && item.artifact?.preview?.kind === "animation") ?? first;
}

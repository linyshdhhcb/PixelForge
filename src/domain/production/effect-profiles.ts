import { EffectStage, type AssetSpec, type EffectLook, type ProductionType } from "@/contracts/asset-plan";

export const effectProfiles = {
  "skill-effect": { stages: ["charge", "release", "impact", "dissipate"], loops: false, defaultElement: "ice", sizes: [64, 128] },
  "hit-effect": { stages: ["impact"], loops: false, defaultElement: "fire", sizes: [64, 128] },
  "particle-effect": { stages: ["sustain"], loops: true, defaultElement: "fire", sizes: [64, 128] },
  "weather-effect": { stages: ["sustain"], loops: true, defaultElement: "ice", sizes: [64, 128] },
} as const;
export type EffectProduction = keyof typeof effectProfiles;

export function effectProduction(value: ProductionType | undefined): EffectProduction | undefined {
  if (value && Object.hasOwn(effectProfiles, value)) return value as EffectProduction;
}

export const effectStageLabels = {
  charge: ["蓄力", "Charge"], release: ["释放", "Release"], sustain: ["持续", "Sustain"],
  impact: ["命中", "Impact"], dissipate: ["消散", "Dissipate"], sequence: ["完整序列", "Full sequence"],
} as const;

export function compileEffectVariants(production: EffectProduction, input: {
  variants: readonly (AssetSpec["variant"] & { requirement: "required" | "optional" | "excluded" })[];
  directions: readonly string[];
}, locale: "zh-CN" | "en") {
  const profile = effectProfiles[production];
  const single = input.variants.length === 1 ? input.variants[0] : undefined;
  const stageAlias = profile.stages.length === 1 && single && !single.effectStage && !EffectStage.safeParse(single.key).success
    ? single : undefined;
  const overrides = new Map(input.variants.map(variant => [variant.effectStage ?? EffectStage.safeParse(variant.key).data, variant]));
  if (stageAlias) overrides.set(profile.stages[0], stageAlias);
  const labels = locale === "zh-CN" ? 0 : 1;
  const rows = EffectStage.options.map(stage => {
    const override = overrides.get(stage);
    const supported = profile.stages.some(item => item === stage);
    return {
      variant: { key: stage, label: effectStageLabels[stage][labels], effectStage: stage,
        direction: production === "hit-effect" ? input.directions[0] ?? override?.direction ?? "E" : undefined,
        color: override?.color, stageDurationMs: override?.stageDurationMs } satisfies AssetSpec["variant"],
      requirement: supported ? override?.requirement ?? "required" : "excluded" as const,
    };
  });
  const extras = input.variants.filter(variant => variant !== stageAlias && !variant.effectStage && !EffectStage.safeParse(variant.key).success);
  const leaves: Array<{ variant: AssetSpec["variant"]; requirement: (typeof rows)[number]["requirement"] }> =
    [...rows, ...extras.map(({ requirement, ...variant }) => ({ variant, requirement }))];
  const compiled = leaves.filter(row => row.requirement === "required" && row.variant.effectStage);
  if (production === "skill-effect" && compiled.length > 1) {
    leaves.push({ variant: { key: "sequence", label: effectStageLabels.sequence[labels], effectStage: "sequence" }, requirement: "required" });
  }
  return leaves;
}

export function defaultEffectLook(production: EffectProduction): EffectLook {
  return { element: effectProfiles[production].defaultElement, intensity: "medium" };
}

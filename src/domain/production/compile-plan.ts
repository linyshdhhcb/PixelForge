import { EffectStage, GrowthStage, ProductionState, PROJECT_VARIANT_LIMIT, Season, type AssetIntent, type AssetRequest, type AssetSpec, type EngineChoice, type PlanBlocker,
  type PlanIR, type PlanSlot, type ProductionBudget } from "@/contracts/asset-plan";
import type { Palette } from "@/contracts/style";
import { canonicalDigest } from "@/domain/canonical-json";
import { assetProfiles, PROFILE_VERSION } from "./asset-profiles";
import { clipPlayback } from "./animation-playback";
import { compileEffectVariants, defaultEffectLook, effectProduction } from "./effect-profiles";
import { expandMapIntent } from "./farm-components";

type Route = (spec: AssetSpec) => EngineChoice | null;
type Locale = "zh-CN" | "en";

export class PlanProblem extends Error {
  constructor(readonly reason: "duplicate_asset" | "duplicate_variant" | "unknown_dependency" | "dependency_cycle" | "too_many_slots", readonly key?: string) {
    super(reason);
  }
}

function genericAnimation(asset: AssetRequest) {
  return asset.animation && ["prop", "environment", "ui"].includes(asset.profile) &&
    !["map-object", "background", "glyphs"].some(production => production === asset.production)
    ? asset.animation : undefined;
}

function variants(asset: AssetRequest, locale: Locale): { variant: AssetSpec["variant"]; requirement: PlanSlot["requirement"] }[] {
  const effect = effectProduction(asset.production);
  if (asset.profile === "effect" && effect) return compileEffectVariants(effect, asset, locale);
  if (asset.profile === "character" && asset.production !== "portrait") {
    const defaultDirections = asset.production === "openbone" ? ["E", "W"]
      : asset.production === "spritekiln" ? ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] : ["N", "E", "S", "W"];
    const directions = [...new Set(asset.directions.length ? asset.directions : defaultDirections)];
    const actions = [...new Set(asset.actions.length ? asset.actions : ["idle", asset.production === "openbone" ? "wave" : "walk"])];
    const pairs = asset.variants.filter(variant => variant.direction && variant.action && !variant.expression);
    const combinations = pairs.length
      ? pairs.map(({ key, direction, action }) => ({ key, direction: direction!, action: action! }))
      : directions.flatMap(direction => actions.map(action => ({
      key: `${direction.toLowerCase()}-${action}`, direction, action,
      })));
    if (asset.production === "npc" && asset.variants.some(variant => variant.expression) &&
        !combinations.some(variant => variant.direction === "S" && variant.action === "idle")) {
      combinations.push({ key: "s-idle", direction: "S", action: "idle" });
    }
    const extra = asset.variants.filter(variant => !combinations.some(({ key }) => variant.key === key));
    const fixedColor = extra.length === 1 && extra[0]?.requirement === "required" ? extra[0].color : undefined;
    const coverage = combinations.map(({ key, direction, action }) => {
      const override = asset.variants.find(variant => variant.key === key);
      return {
        variant: { key, label: override?.label ?? `${direction} / ${action}`, direction, action,
          color: override?.color ?? fixedColor, outfit: override?.outfit, frameDurationMs: override?.frameDurationMs, frameEdit: override?.frameEdit,
          ...(override?.playback && { playback: override.playback }) },
        requirement: override?.requirement ?? "required" as const,
      };
    });
    return fixedColor && !extra[0]?.expression ? coverage : [...coverage, ...extra.map(({ requirement, ...variant }) => ({ requirement, variant }))];
  }
  if (!genericAnimation(asset) && (asset.production === "tree" || asset.production === "crop")) {
    const definitions = asset.production === "tree"
      ? { spring: ["春季", "Spring"], summer: ["夏季", "Summer"], autumn: ["秋季", "Autumn"], winter: ["冬季", "Winter"] }
      : { seed: ["播种", "Seed"], growing: ["生长", "Growing"], mature: ["成熟", "Mature"] };
    const choices = asset.variants.length ? asset.variants : Object.entries(definitions).map(([key, labels]) =>
      ({ key, label: labels[locale === "zh-CN" ? 0 : 1]!, requirement: "required" as const }));
    return choices.map(({ requirement, ...variant }) => ({ requirement, variant: {
      ...variant,
      season: ("season" in variant ? variant.season : undefined) ?? Season.safeParse(variant.key).data,
      growth: ("growth" in variant ? variant.growth : undefined) ?? GrowthStage.safeParse(variant.key).data,
    } }));
  }
  if (!genericAnimation(asset) && (asset.production === "chest" || asset.production === "button")) {
    if (asset.variants.length) {
      return asset.variants.map(({ requirement, ...variant }) => ({
        variant: { ...variant, state: variant.state ?? ProductionState.safeParse(variant.key).data },
        requirement,
      }));
    }
    const labels = { closed: ["关闭", "Closed"], open: ["打开", "Open"], normal: ["正常", "Normal"],
      hover: ["悬停", "Hover"], disabled: ["禁用", "Disabled"] } as const;
    const states = asset.production === "chest" ? (["closed", "open"] as const) : (["normal", "hover", "disabled"] as const);
    return states.map(state => ({ variant: { key: state, state, label: labels[state][locale === "zh-CN" ? 0 : 1] }, requirement: "required" }));
  }
  return asset.variants.length
    ? asset.variants.map(({ requirement, ...variant }) => ({ variant, requirement }))
    : [{ variant: { key: "default", label: asset.name }, requirement: "required" }];
}

function variantForm(asset: AssetRequest, variant: AssetSpec["variant"]): AssetSpec["form"] {
  if (genericAnimation(asset) || (asset.production === "water-loop" && asset.profile === "environment")) return "clip";
  if (asset.profile === "character" && (asset.production === "portrait" ||
    ((asset.production === "npc" || asset.production === "creature") &&
      (variant.expression || (variant.action === "idle" && !variant.playback))))) return "still";
  return assetProfiles[asset.profile].form;
}

export function plansRequiredAnimation(asset: AssetRequest, locale: Locale, playback?: "loop" | "once") {
  return variants(asset, locale).some(({ requirement, variant }) => {
    if (requirement !== "required" || variantForm(asset, variant) !== "clip") return false;
    if (!playback) return true;
    if (asset.profile === "effect" && (!effectProduction(asset.production) || !variant.effectStage)) return false;
    if (asset.production === "openbone" && !variant.playback) return false;
    return clipPlayback({ profile: asset.profile, production: asset.production, variant, animation: genericAnimation(asset) }) === playback;
  });
}

export function requiredVariantCount(asset: AssetRequest, locale: Locale) {
  return variants(asset, locale).filter(row => row.requirement === "required").length;
}

function resolvedPalette(project: Palette, pack?: string[], asset?: string[]) {
  const projectColors = project.colors.map(({ hex }) => hex.toLowerCase());
  const packColors = pack?.map(color => color.toLowerCase());
  const assetColors = asset?.map(color => color.toLowerCase());
  const inherited = project.policy === "strict" ? projectColors : null;
  const conflict = (packColors && inherited && !packColors.every(color => inherited.includes(color)))
    || (assetColors && (packColors ?? inherited) && !assetColors.every(color => (packColors ?? inherited)!.includes(color)));
  const colors = [...new Set(assetColors ?? packColors ?? projectColors)];
  const policy = inherited || packColors || assetColors ? "strict" : "guided";
  return { policy, colors, conflict: Boolean(conflict) || (policy === "strict" && colors.length < 2) } as const;
}

export function compilePlan(input: {
  intent: AssetIntent;
  style: { id: string; digest: string; palette: Palette };
  planningSkills?: PlanIR["planningSkills"];
  palette?: string[];
  locale?: Locale;
  budget: ProductionBudget;
  route: Route;
  candidates?: (spec: AssetSpec) => EngineChoice[];
  requestedPixelEngine?: (spec: AssetSpec) => PlanSlot["requestedPixelEngine"];
  projectScope?: PlanIR["projectScope"];
  unresolvedAssets?: ReadonlySet<string>;
}): PlanIR {
  const { style, budget, route } = input;
  const intent = expandMapIntent(input.intent);
  const byKey = new Map(intent.assets.map(asset => [asset.key, asset]));
  if (byKey.size !== intent.assets.length) throw new PlanProblem("duplicate_asset");
  const completed = new Map<string, PlanSlot[]>();
  const visiting = new Set<string>();
  const slots: PlanSlot[] = [];

  function compileAsset(key: string): PlanSlot[] {
    const cached = completed.get(key);
    if (cached) return cached;
    if (visiting.has(key)) throw new PlanProblem("dependency_cycle", key);
    const asset = byKey.get(key);
    if (!asset) throw new PlanProblem("unknown_dependency", key);
    visiting.add(key);
    const effect = asset.profile === "effect" ? effectProduction(asset.production) : undefined;
    const variantKeys = asset.variants.map(variant => effect
      ? variant.effectStage ?? EffectStage.safeParse(variant.key).data ?? variant.key : variant.key);
    if (new Set(variantKeys).size !== asset.variants.length) {
      throw new PlanProblem("duplicate_variant", key);
    }
    const dependencies = [...new Set(asset.dependsOn)].sort().flatMap(dependency =>
      compileAsset(dependency).filter(slot => slot.requirement === "required"));
    const noRequiredDependency = asset.dependsOn.some(dependency =>
      !completed.get(dependency)?.some(slot => slot.requirement === "required"));
    const profile = assetProfiles[asset.profile];
    const size = asset.size ?? (asset.production === "farm-map" || asset.production === "farm-shore" ? 16
      : effect || asset.production === "spritekiln" || asset.production === "openbone" || asset.production === "map-cottage" ? 64 : profile.defaultSize);
    const { conflict, ...palette } = resolvedPalette(style.palette, input.palette, asset.palette);
    const rows: PlanSlot[] = [];
    const compiledVariants = variants(asset, input.locale ?? "en");
    if (new Set(compiledVariants.map(row => row.variant.key)).size !== compiledVariants.length) {
      throw new PlanProblem("duplicate_variant", key);
    }
    for (const { variant, requirement } of compiledVariants) {
      const form = variantForm(asset, variant);
      const animation = genericAnimation(asset);
      const spec = { key, name: asset.name, profile: asset.profile, production: asset.production, form,
        description: asset.description, ...(asset.unit && { unit: asset.unit }),
        ...(animation && { animation }),
        ...(asset.frameCount && form === "clip" && variant.effectStage !== "sequence" && { frameCount: asset.frameCount }), glyphs: asset.glyphs, archetype: asset.archetype, seed: asset.seed, color: asset.color, size, palette, variant,
        ...(effect && { effect: asset.effect ?? defaultEffectLook(effect) }),
        ...(asset.production === "farm-map" && { layout: asset.layout }) };
      const blockedBy: PlanBlocker[] = [];
      if (input.unresolvedAssets?.has(key)) blockedBy.push("planning_incomplete");
      else if (!profile.workerSizes.includes(size)) blockedBy.push("unsupported_size");
      const dimensionsUnsupported = asset.profile === "character" && asset.production !== "portrait" ? !variant.direction && !(asset.production === "npc" && variant.expression)
        : asset.directions.length > (effect === "hit-effect" ? 1 : 0) || asset.actions.length > 0;
      if (dimensionsUnsupported || (variant.frameEdit && asset.production !== "openbone") ||
          (variant.outfit && asset.production !== "npc")) blockedBy.push("unsupported_dimensions");
      if (conflict || (palette.policy === "strict" && [asset.color, variant.color].some(color => color && !palette.colors.includes(color.toLowerCase())))) {
        blockedBy.push("style_conflict");
      }
      const portraitBase = variant.expression
        ? rows.find(row => row.spec.variant.direction === "S" && row.spec.variant.action === "idle") : undefined;
      const slotDependencies = variant.effectStage === "sequence" ? rows.filter(row => row.requirement === "required" && row.spec.variant.effectStage)
        : portraitBase ? [...dependencies, portraitBase] : dependencies;
      const terrain = spec.production === "farm-map" ? slotDependencies.filter(slot =>
        slot.spec.production === "autotile" || slot.spec.production === "farm-shore") : [];
      const incompatibleMap = spec.production === "farm-map" &&
        (terrain.length !== 1 || terrain[0]?.spec.size !== size ||
          slotDependencies.some(slot => !["autotile", "farm-shore", "map-object", "map-cottage", "map-tree"].some(kind => kind === slot.spec.production)));
      if (noRequiredDependency || slotDependencies.some(slot => slot.blockedBy.length || slot.requirement === "excluded") ||
          (asset.production === "npc" && variant.expression && !portraitBase) || incompatibleMap) blockedBy.push("dependency_unavailable");
      const engine = requirement === "excluded" ? null : route(spec);
      if (!engine && !blockedBy.length && requirement !== "excluded") blockedBy.push("capability_unavailable");
      const requestedPixelEngine = !engine && requirement !== "excluded" && input.requestedPixelEngine?.(spec);
      const digest = canonicalDigest({
        compiler: PROFILE_VERSION, spec, styleId: style.id, styleDigest: style.digest,
        engine, dependencies: slotDependencies.map(slot => slot.digest),
        ...(requestedPixelEngine && { requestedPixelEngine }),
      });
      const engineCandidates = engine && input.candidates?.(spec);
      rows.push({ id: `${key}:${variant.key}`, spec, requirement, dependencies: slotDependencies.map(slot => slot.id), engine, blockedBy, digest,
        ...(engineCandidates && { engineCandidates }), ...(requestedPixelEngine && { requestedPixelEngine }) });
    }
    slots.push(...rows);
    visiting.delete(key);
    completed.set(key, rows);
    return rows;
  }

  for (const asset of intent.assets) compileAsset(asset.key);
  if (slots.filter(slot => slot.requirement !== "excluded").length > (input.projectScope ? PROJECT_VARIANT_LIMIT : 128)) {
    throw new PlanProblem("too_many_slots");
  }
  const body = { version: 1 as const, compilerVersion: PROFILE_VERSION, styleRevisionId: style.id, styleDigest: style.digest, budget, intent, slots,
    ...(input.projectScope && { projectScope: input.projectScope }),
    ...(input.planningSkills && { planningSkills: input.planningSkills }) };
  return { ...body, digest: canonicalDigest(body) };
}

export function changedSlots(previous: PlanIR, next: PlanIR) {
  const previousById = new Map(previous.slots.map(slot => [slot.id, slot]));
  const nextIds = new Set(next.slots.map(slot => slot.id));
  return {
    affected: next.slots.filter(slot => {
      const before = previousById.get(slot.id);
      return !before || before.digest !== slot.digest || before.requirement !== slot.requirement;
    }).map(slot => slot.id),
    removed: previous.slots.filter(slot => !nextIds.has(slot.id)).map(slot => slot.id),
  };
}

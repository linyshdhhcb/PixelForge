import { organizeCharacter,wardrobeIssue } from "./character-identity";
import { dedicatedDelivery, isSpriteProfile } from "./sprite-contract";
import { ASSETS_PER_PLANNING_CALL, EffectStage, GrowthStage, ProductionState, PROJECT_VARIANT_LIMIT, Season, type AssetIntent, type AssetRequest, type AssetSpec, type EngineChoice, type PlanBlocker,
  type PlanIR, type PlanSlot, type ProductionBudget, VoxelRequest } from "@/contracts/asset-plan";
import { VOXEL_SLOT_BYTES } from "@/contracts/voxel";
import {selectStyle,styleFamily} from "./style-guide";
import type { Palette, StylePayload } from "@/contracts/style";
import { canonicalDigest } from "@/domain/canonical-json";
import { assetProfiles, PROFILE_VERSION } from "./asset-profiles";
import { clipPlayback } from "./animation-playback";
import { compileEffectVariants, defaultEffectLook, effectProduction, effectProfiles } from "./effect-profiles";
import { expandMapIntent } from "./farm-components";

type Route = (spec: AssetSpec) => EngineChoice | null;
type Locale = "zh-CN" | "en";

export class PlanProblem extends Error {
  constructor(readonly reason: "duplicate_asset" | "duplicate_variant" | "unknown_dependency" | "dependency_cycle" | "too_many_slots" |
    "voxel_opt_in" | "voxel_delivery" | "voxel_style" | "voxel_budget", readonly key?: string) {
    super(reason);
  }
}

function genericAnimation(asset: AssetRequest, variant?: AssetSpec["variant"]) {
  if (!isSpriteProfile(asset.profile) || asset.production === "spritekiln" ||
      dedicatedDelivery({ ...asset, form: "clip" })) return undefined;
  if (asset.animation) return asset.animation;
  // Ordinary animated variants may coexist with a static variant in one asset.
  // Character actions already carry their native playback convention.
  return variant?.playback && (asset.profile !== "character" || asset.production === "portrait")
    ? { playback: variant.playback } : undefined;
}

function variants(asset: AssetRequest, locale: Locale): { variant: AssetSpec["variant"]; requirement: PlanSlot["requirement"] }[] {
  if (asset.production === "voxel-static") return [{variant:{key:"default",label:asset.name},requirement:"required"}];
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
      const playback = override?.playback ?? (asset.production === "openbone" ? asset.animation?.playback : undefined);
      return {
        variant: { key, label: override?.label ?? `${direction} / ${action}`, direction, action,
          color: override?.color ?? fixedColor, outfit: override?.outfit, frameDurationMs: override?.frameDurationMs, frameEdit: override?.frameEdit,
          ...(playback && { playback }) },
        requirement: override?.requirement ?? "required" as const,
      };
    });
    return fixedColor && !extra[0]?.expression ? coverage : [...coverage, ...extra.map(({ requirement, ...variant }) => ({ requirement, variant }))];
  }
  // One axis can be expanded safely. Multiple axes need explicit variant
  // tuples so that views, colors and actions are never silently multiplied.
  if (!asset.variants.length && isSpriteProfile(asset.profile) &&
      !dedicatedDelivery({ ...asset, form: genericAnimation(asset) ? "clip" : "still" })) {
    const directions = [...new Set(asset.directions)];
    const actions = [...new Set(asset.actions)];
    if (directions.length && actions.length <= 1) return directions.map(direction => ({
      variant: { key: direction.toLowerCase(), label: direction, direction, action: actions[0] }, requirement: "required",
    }));
    if (actions.length && directions.length <= 1) return actions.map(action => ({
      variant: { key: action, label: action, action, direction: directions[0] }, requirement: "required",
    }));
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

export function singleEffectTimeline(asset:AssetRequest):AssetSpec["effectTimeline"] {
 const kind=effectProduction(asset.production);
 if(asset.profile!=="effect"||!kind||effectProfiles[kind].loops||effectProfiles[kind].stages.length!==1)return;
 const text=asset.description;
 const hold=/定格|保持末帧|保留(?:残|尾|印|痕)|不(?:要|需|必)?(?:消失|消散|淡出|散去)|(?:do not|never|no) (?:fade|dissolve)|hold (?:the )?(?:last|final)|persistent (?:mark|residue)/i;
 const dissolve=/消[失隐散退]|散去|渐隐|淡出|归零|湮灭|熄灭|末帧(?:完全)?透明|透明(?:结尾|收尾|末帧)|dissipat|vanish|disappear|fade[sd]? (?:out|away|to)|dissolve|end transparent/i;
 return {version:"one-shot/1",end:hold.test(text)?"hold":dissolve.test(text)?"dissolve":"free"};
}
function variantForm(asset: AssetRequest, variant: AssetSpec["variant"]): AssetSpec["form"] {
  if (asset.production === "voxel-static") return "still";
  if (asset.profile === "character" && asset.production === "npc" && variant.expression) return "still";
  if (genericAnimation(asset, variant) || (asset.production === "water-loop" && asset.profile === "environment")) return "clip";
  if (asset.profile === "character" && (asset.production === "portrait" ||
    ((!asset.production || asset.production === "npc" || asset.production === "creature") &&
      (variant.expression || (variant.action === "idle" && !variant.playback))))) return "still";
  return assetProfiles[asset.profile].form;
}

type Delivery = Pick<AssetSpec, "profile" | "production" | "form">;

function missingViews(asset: AssetRequest, rows: ReturnType<typeof variants>) {
  return asset.directions.some(direction => !rows.some(row => row.variant.direction === direction)) ||
    asset.actions.some(action => !rows.some(row => row.variant.action === action));
}

// Run the same loss-of-intent checks for planner tools and structured inputs.
// Runtime availability and a specific engine's size limits belong to routing.
function deliveryChecks(asset: AssetRequest, rows: ReturnType<typeof variants>) {
  const effect = asset.profile === "effect" && effectProduction(asset.production);
  const incompatibleStage = effect && asset.variants.some(item => {
    const stage = item.effectStage ?? EffectStage.safeParse(item.key).data;
    return item.requirement !== "excluded" && stage && !effectProfiles[effect].stages.some(value => value === stage);
  });
  const missing = missingViews(asset, rows);
  const hasClip = rows.some(row => row.requirement === "required" && variantForm(asset, row.variant) === "clip");
  return (variant: AssetSpec["variant"], form: AssetSpec["form"]) => {
    if (asset.production === "glyphs" && !asset.glyphs?.trim()) return "List the requested printable characters in glyphs.";
    if (asset.glyphs && asset.production !== "glyphs") return "A glyph atlas needs ui/glyphs.";
    if (asset.layout && asset.production !== "farm-map") return "A layout needs map/farm-map and its tile dependencies.";
    if (asset.effect && !effect) return "Use an effect production for a staged effect. Omit effect metadata for an ordinary sprite.";
    if (incompatibleStage || (variant.effectStage && !effect))
      return "The requested stage does not belong to this production. Use the correct effect or animation.beats for an ordinary clip.";
    if (effect && asset.animation && (asset.animation.beats || asset.animation.playback !== (effectProfiles[effect].loops ? "loop" : "once")))
      return "Use the matching effect stages and playback. Particle/weather effects loop, hit and skill effects play once.";
    if (asset.animation && !genericAnimation(asset) && !effect && (asset.production !== "openbone" || asset.animation.beats))
      return "This delivery cannot encode that timeline. Preserve the specialized output and use a compatible motion specification.";
    if (asset.profile === "character" && asset.production !== "portrait") {
      if (!(asset.production === "npc" && variant.expression) && (!variant.direction || !variant.action))
        return "Give each character action a direction and action.";
    } else if (isSpriteProfile(asset.profile) && !dedicatedDelivery({ ...asset, form })) {
      if (missing) return "List the requested views as explicit direction/action tuples.";
    } else if (asset.directions.length > (effect === "hit-effect" ? 1 : 0) || asset.actions.length)
      return "This delivery cannot represent these directions or actions.";
    const wardrobe=wardrobeIssue(variant,rows,asset.size);
    if(wardrobe)return wardrobe;
    if ((variant.frameEdit && asset.production !== "openbone") || (variant.outfit && asset.production !== "npc"))
      return "Use frameEdit only for editable rigs and outfit only for a swappable NPC.";
    if (form === "still" && (variant.playback || variant.frameDurationMs || ((asset.frameCount ?? 1) > 1 && !hasClip)))
      return "A still cannot encode motion. Set animation.playback on the sprite or playback on the character action.";
    if (form === "clip" && asset.frameCount === 1) return "A playable clip needs at least two frames.";
    if (form === "still" && asset.production === "chest" && !["open", "closed"].some(value => value === variant.state))
      return "Use open or closed for each chest state.";
    if (form === "still" && asset.production === "button" && !["normal", "hover", "disabled"].some(value => value === variant.state))
      return "Use normal, hover or disabled for each button state.";
  };
}

export function deliveryIssue(asset: AssetRequest, locale: Locale, contracts: readonly Delivery[]) {
  const rows = variants(asset, locale);
  const check = deliveryChecks(asset, rows);
  for (const { variant, requirement } of rows) {
    if (requirement === "excluded") continue;
    const form = variantForm(asset, variant);
    const issue = check(variant, form);
    if (issue) return issue;
    if (!contracts.some(contract => contract.profile === asset.profile && contract.production === asset.production && contract.form === form))
      return "Unsupported profile, production and form combination. Select a listed delivery convention for this profile, or omit production for a standalone sprite. Keep the subject in the description.";
  }
}

export function plansRequiredAnimation(asset: AssetRequest, locale: Locale, playback?: "loop" | "once") {
  return variants(asset, locale).some(({ requirement, variant }) => {
    if (requirement !== "required" || variantForm(asset, variant) !== "clip") return false;
    if (!playback) return true;
    if (asset.profile === "effect" && (!effectProduction(asset.production) || !variant.effectStage)) return false;
    if (asset.production === "openbone" && !variant.playback) return false;
    return clipPlayback({ profile: asset.profile, production: asset.production, variant, animation: genericAnimation(asset, variant) }) === playback;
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

/** The fixed camera and lighting cannot promise a project's locked sprite rendering rules. */
export function voxelStyleConflict(style: StylePayload, pack?: string[], asset?: string[]) {
  const locks = new Set(style.locks);
  for (const [field, source] of Object.entries(style.guide?.sources ?? {})) {
    if (source === "locked") locks.add(field as import("@/contracts/style").StyleLock);
  }
  if (locks.has("camera") || locks.has("scale") || locks.has("lighting") || locks.has("detailDensity") ||
      (locks.has("outline") && style.outline.widthPx && style.outline.policy !== "none") ||
      (locks.has("transparency") && style.transparency !== "binary") ||
      (locks.has("references") && style.references.length)) return true;
  const source = locks.has("palette") ? { ...style.palette, policy: "strict" as const } : style.palette;
  const resolved = resolvedPalette(source, pack, asset);
  return resolved.conflict || resolved.colors.length < 2;
}

function voxelIntent(intent: AssetIntent, voxel: VoxelRequest): AssetIntent {
  const asset = intent.assets[0];
  if (!VoxelRequest.safeParse(voxel).success || !asset || intent.assets.length !== 1 ||
      asset.production !== "voxel-static" || (asset.profile !== "prop" && asset.profile !== "environment" && asset.profile !== "character") ||
      (asset.size !== undefined && asset.size !== voxel.cellPx) || asset.actions.length || asset.directions.length ||
      asset.dependsOn.length || asset.animation || asset.frameCount || asset.glyphs || asset.layout || asset.effect ||
      asset.color || asset.seed !== undefined || asset.archetype || asset.unit || asset.variants.length > 1 ||
      asset.variants.some(v => v.key !== "default" || v.requirement !== "required" ||
        Object.keys(v).some(key => !["key", "label", "requirement"].includes(key)))) {
    throw new PlanProblem("voxel_delivery");
  }
  return { ...intent, assets: [{ ...asset, size: voxel.cellPx,
    variants: [{ key: "default", label: asset.variants[0]?.label ?? asset.name.slice(0, 60), requirement: "required" }] }] };
}

export function compilePlan(input: {
  intent: AssetIntent;
  voxel?: VoxelRequest;
  style: { id: string; digest: string; palette: Palette; payload?:import("@/contracts/style").StylePayload };
  characterIdentity?: boolean;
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
  const { voxel } = input;
  if (!voxel && input.intent.assets.some(asset => asset.production === "voxel-static")) throw new PlanProblem("voxel_opt_in");
  if (voxel && budget.maxOutputBytes < VOXEL_SLOT_BYTES) throw new PlanProblem("voxel_budget");
  if (voxel && (input.projectScope || input.characterIdentity)) throw new PlanProblem("voxel_delivery");
  const intent = voxel ? voxelIntent(input.intent, voxel) : expandMapIntent(input.intent);
  if (voxel && style.payload && voxelStyleConflict(style.payload, input.palette, intent.assets[0]!.palette)) {
    throw new PlanProblem("voxel_style");
  }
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
    const extensions = style.payload?.exceptions.filter(e=>e.family===styleFamily(asset)&&e.rule==="palette_extension").flatMap(e=>e.colors??[])??[];
    const lockedPalette = style.payload?.locks?.includes("palette");
    const source = lockedPalette && style.payload ? style.payload.palette : style.palette;
    const inherited = extensions.length ? { ...source, colors: [...source.colors,
      ...extensions.map((hex, index) => ({ hex, index: index + source.colors.length }))] } : source;
    const { conflict, ...availableColors } = resolvedPalette(
      lockedPalette ? { ...inherited, policy: "strict" } : inherited, input.palette, asset.palette);
    const rows: PlanSlot[] = [];
    const compiledVariants = variants(asset, input.locale ?? "en");
    if (new Set(compiledVariants.map(row => row.variant.key)).size !== compiledVariants.length) {
      throw new PlanProblem("duplicate_variant", key);
    }
    const links=input.characterIdentity?organizeCharacter(asset,compiledVariants,size,style.id):undefined;
    const check = deliveryChecks(asset, compiledVariants);
    for (const { variant, requirement } of compiledVariants) {
      const character=links?.get(variant.key);
      const form = variantForm(asset, variant);
      const animation = form === "clip" ? genericAnimation(asset, variant) : undefined;
      const picked=style.payload
        ?selectStyle(style.payload,style.digest,asset,character?{...variant,color:undefined}:variant,availableColors,asset.palette?"asset":input.palette?"pack":"project"):undefined;
      // Default guides previously carried no alpha gate. Keep explicit rules strict.
      if(picked && style.payload && !(style.payload.locks?.length||extensions.length||style.payload.guide||style.payload.references.length||availableColors.colors.length>12))
        picked.guide.advisoryAlpha=true;
      const selectedPalette = picked?.palette ?? availableColors;
      if (voxel && (conflict || selectedPalette.colors.length < 2 || selectedPalette.colors.length > 12)) {
        throw new PlanProblem("voxel_style");
      }
      const palette = voxel ? { policy: "strict" as const, colors: selectedPalette.colors } : selectedPalette;
      const effectTimeline=singleEffectTimeline(asset);
      const spec = { ...(character&&{character}), ...(effectTimeline&&{effectTimeline}), ...(picked&&{styleGuide:picked.guide}), key, name: asset.name, profile: asset.profile, production: asset.production, form,
        ...(voxel && { voxel: { grid: voxel.grid, camera: "voxel-camera/1", cellsPerMeter: 16, recipe: "voxel-recipe/3", mesh: "voxel-mesh/1" } as const }),
        description: asset.description, ...(asset.unit && { unit: asset.unit }),
        ...(animation && { animation }),
        ...(asset.frameCount && form === "clip" && variant.effectStage !== "sequence" && { frameCount: asset.frameCount }), glyphs: asset.glyphs, archetype: asset.archetype, seed: asset.seed, color: asset.color, size, palette, variant,
        ...(effect && { effect: asset.effect ?? defaultEffectLook(effect) }),
        ...(asset.production === "farm-map" && { layout: asset.layout }) };
      const blockedBy: PlanBlocker[] = [];
      if (input.unresolvedAssets?.has(key) || (asset.profile === "other" && /^unplanned-\d+$/.test(variant.key))) blockedBy.push("planning_incomplete");
      else if (!voxel && !profile.workerSizes.includes(size)) blockedBy.push("unsupported_size");
      if (!voxel && requirement !== "excluded" && check(variant, form)) blockedBy.push("unsupported_dimensions");
      if (character&&(!palette.colors.length||palette.colors.length>12))blockedBy.push("style_conflict");
      if (conflict || (palette.policy === "strict" && [asset.color, variant.color].some(color => color && !palette.colors.includes(color.toLowerCase())))) {
        blockedBy.push("style_conflict");
      }
      const portraitBase = variant.expression
        ? rows.find(row => row.spec.variant.direction === "S" && row.spec.variant.action === "idle") : undefined;
      const inheritedView=character?.parent?rows.find(s=>s.id===character.parent):undefined;
      if(character?.parent&&!inheritedView)blockedBy.push("dependency_unavailable");
      const slotDependencies = inheritedView?[...dependencies,inheritedView]:variant.effectStage === "sequence" ? rows.filter(row => row.requirement === "required" && row.spec.variant.effectStage)
        : portraitBase ? [...dependencies, portraitBase] : dependencies;
      const terrain = spec.production === "farm-map" ? slotDependencies.filter(slot =>
        slot.spec.production === "autotile" || slot.spec.production === "farm-shore") : [];
      const incompatibleMap = spec.production === "farm-map" &&
        (terrain.length !== 1 || terrain[0]?.spec.size !== size ||
          slotDependencies.some(slot => !["autotile", "farm-shore", "map-object", "map-cottage", "map-tree"].some(kind => kind === slot.spec.production)));
      if (noRequiredDependency || slotDependencies.some(slot => slot.blockedBy.length || slot.requirement === "excluded") ||
          (asset.production === "npc" && variant.expression && !portraitBase) || incompatibleMap) blockedBy.push("dependency_unavailable");
      const engine = requirement === "excluded" || blockedBy.includes("planning_incomplete") ||
        blockedBy.includes("unsupported_dimensions") ? null : route(spec);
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
  // A short brief can expand to hundreds of actual variants. The batch size
  // limits one run, never the whole plan. Count after map and stage expansion.
  const included = slots.filter(slot => slot.requirement !== "excluded");
  if (included.length > PROJECT_VARIANT_LIMIT) throw new PlanProblem("too_many_slots");
  const requiredVariants = included.filter(slot => slot.requirement === "required").length;
  const assetCount = input.projectScope?.assetCount ?? input.intent.assets.length;
  const projectScope = input.projectScope || assetCount > ASSETS_PER_PLANNING_CALL || requiredVariants > budget.maxVariants
    ? { assetCount, requiredVariants, planningGroups: input.projectScope?.planningGroups ?? (input.planningSkills ? 1 : 0) }
    : undefined;
  const body = { version: 1 as const, compilerVersion: PROFILE_VERSION, styleRevisionId: style.id, styleDigest: style.digest, budget, intent, slots,
    ...(projectScope && { projectScope }),
    ...(input.planningSkills && { planningSkills: input.planningSkills }) };
  return { ...body, digest: canonicalDigest(body) };
}

export function changedSlots(previous: PlanIR, next: PlanIR) {
  const previousById = new Map(previous.slots.filter(slot => slot.requirement !== "excluded").map(slot => [slot.id, slot]));
  const included = next.slots.filter(slot => slot.requirement !== "excluded");
  const nextIds = new Set(included.map(slot => slot.id));
  return {
    affected: included.filter(slot => {
      const before = previousById.get(slot.id);
      return !before || before.digest !== slot.digest || before.requirement !== slot.requirement;
    }).map(slot => slot.id),
    removed: [...previousById.keys()].filter(id => !nextIds.has(id)),
  };
}

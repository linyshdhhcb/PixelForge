import {
  CharacterAvatarGenerator, CharacterCustomizationService, CreatureGenerator, DEFAULT_ALCHEMY_INTERIOR,
  DEFAULT_COTTAGE_INTERIOR, DEFAULT_FORGE_INTERIOR, DEFAULT_STRUCTURE_CATALOG, DEFAULT_STYLE_PROFILES,
  FarmingAndCropGenerator, InteriorGenerator, NatureGenerator, PixelBuffer, StructureGenerator, TerrainAutotiler,
  TERRAIN_MATERIALS, type ArtStyleProfile, type CreatureSpeciesId, type CropSpeciesId, type NpcProfessionArchetypeId,
  type FurnitureKind, type TerrainMaterialId, type TreeSpeciesId,
} from "@pixelproject/ppae";
import { Outfit, PlanDirection, type AssetSpec, type SlotOutput } from "@/contracts/asset-plan";
import { canonicalDigest } from "@/domain/canonical-json";
import type { AssetEngine } from "../registry";
import { rasterImage, type Graphic } from "../pixelbolt/pixelbolt";
import { normalizedFrames, ppaeIssue, ppaeStrip, withPalette, type Point, type Source } from "./ppae-raster";
import { catFrame, wolfGait } from "./creature-frames";

export const PPAE_VERSION = "0.2.0-alpha.1+ed98da220d9a.pf2";

const npcKinds = ["villager_farmer", "blacksmith_artisan", "town_guard", "wandering_mage", "forest_ranger",
  "merchant_trader", "elder_scholar", "miner_prospector"] as const satisfies readonly NpcProfessionArchetypeId[];
const creatureKinds = ["emerald_slime", "farm_chicken", "timber_wolf"] as const satisfies readonly CreatureSpeciesId[];
const treeKinds = ["oak", "birch", "pine"] as const satisfies readonly TreeSpeciesId[];
const cropKinds = ["wheat", "carrot", "tomato", "pumpkin"] as const satisfies readonly CropSpeciesId[];
const buildingKinds = ["village_cottage_01", "blacksmith_forge_01", "thatched_peasant_hut_01"];
const interiorKinds = { cottage: DEFAULT_COTTAGE_INTERIOR, forge: DEFAULT_FORGE_INTERIOR, alchemy: DEFAULT_ALCHEMY_INTERIOR };
const furnitureKinds = ["dining_table", "wooden_chair"] as const satisfies readonly FurnitureKind[];
const terrainKinds = ["meadow_grass", "rock_cliff", "snow_frost", "sand_beach"] as const satisfies readonly TerrainMaterialId[];

const sizes = [32, 64];
const directions = PlanDirection.options;
const catDirections = ["N", "E", "S", "W"];
const actions = ["idle", "walk"];
const capabilities: ReturnType<AssetEngine["capabilities"]> = [
  { profile: "character", form: "still", production: "npc", sizes, archetypes: npcKinds, directions, actions: ["idle"], expressions: ["neutral", "happy", "surprised"] },
  { profile: "character", form: "clip", production: "npc", sizes, archetypes: npcKinds, directions, actions: ["walk"] },
  { profile: "character", form: "still", production: "creature", sizes, archetypes: creatureKinds, directions, actions: ["idle"] },
  { profile: "character", form: "clip", production: "creature", sizes,
    archetypes: creatureKinds.filter(kind => kind !== "timber_wolf"), directions, actions: ["walk"] },
  { profile: "character", form: "clip", production: "creature", sizes, archetypes: ["timber_wolf"],
    directions, actions: ["walk"] },
  { profile: "character", form: "still", production: "creature", sizes, archetypes: ["cat"], directions: catDirections, actions: ["idle"] },
  { profile: "character", form: "clip", production: "creature", sizes, archetypes: ["cat"], directions: catDirections, actions: ["walk"] },
  { profile: "environment", form: "still", production: "tree", sizes, archetypes: treeKinds.filter(kind => kind !== "pine"),
    seasons: ["spring", "summer", "autumn", "winter"] },
  { profile: "environment", form: "still", production: "tree", sizes, archetypes: ["pine"], seasons: ["summer", "winter"] },
  { profile: "environment", form: "still", production: "crop", sizes, archetypes: cropKinds, growth: ["seed", "sprout", "growing", "mature", "withered"] },
  { profile: "environment", form: "still", production: "building", sizes: [64], archetypes: buildingKinds },
  { profile: "environment", form: "still", production: "interior", sizes: [64], archetypes: Object.keys(interiorKinds) },
  { profile: "environment", form: "still", production: "furniture", sizes, archetypes: furnitureKinds },
  { profile: "tile", form: "tile", production: "terrain-texture", sizes, archetypes: terrainKinds },
];

function supports(spec: AssetSpec) {
  if (spec.character || spec.variant.outfit === "palette_swap") return false;
  if (spec.variant.outfit && (spec.production !== "npc" || spec.variant.expression)) return false;
  if (!capabilities.some(cap => cap.profile === spec.profile && cap.form === spec.form && cap.production === spec.production &&
        cap.sizes.includes(spec.size) && spec.archetype && cap.archetypes?.includes(spec.archetype) &&
        (!cap.directions || !spec.variant.direction || cap.directions.includes(spec.variant.direction)) &&
        (!cap.actions || !spec.variant.action || cap.actions.includes(spec.variant.action)) &&
        (!cap.seasons || (spec.variant.season && cap.seasons.includes(spec.variant.season))))) return false;
  if (spec.production === "npc" && spec.variant.expression) return spec.form === "still";
  if (spec.production === "npc" || spec.production === "creature") {
    return spec.variant.direction !== undefined && directions.some(direction => direction === spec.variant.direction)
      && spec.variant.action !== undefined && actions.includes(spec.variant.action)
      && spec.form === (spec.variant.action === "walk" ? "clip" : "still");
  }
  if (spec.variant.direction || spec.variant.action || spec.variant.expression) return false;
  if (spec.production === "tree") return spec.variant.season !== undefined;
  if (spec.production === "crop") return spec.variant.growth !== undefined;
  return true;
}

type EnvironmentRecipe = ReturnType<typeof preparePpae>;
export function preparePpae(spec: AssetSpec) {
  if (!supports(spec)) throw ppaeIssue("unsupported_profile");
  const seed = spec.seed ?? parseInt(canonicalDigest({ key: spec.key, archetype: spec.archetype }).slice(0, 8), 16);
  return { format: "ppae/1", upstream: PPAE_VERSION, production: spec.production, archetype: spec.archetype, seed,
    appearance: spec.variant.color?.toLowerCase() ?? spec.color?.toLowerCase(), variant: spec.variant };
}

function nativeProfile(size: number): ArtStyleProfile {
  return size === 32 ? DEFAULT_STYLE_PROFILES["micro-4x4"] : DEFAULT_STYLE_PROFILES["classic-8x8"];
}

function renderCharacter(spec: AssetSpec, recipe: EnvironmentRecipe,
  dependencies: readonly (SlotOutput & { slotId: string })[]): Graphic {
  const size = spec.size;
  const direction = PlanDirection.parse(spec.variant.expression ? "S" : spec.variant.direction);
  const action = spec.variant.action === "walk" ? "walk" : "idle";
  const count = action === "walk" ? 4 : 1;
  const profile = spec.variant.expression ? DEFAULT_STYLE_PROFILES["classic-8x8"] : nativeProfile(size);
  const identity = canonicalDigest({ asset: spec.key, archetype: recipe.archetype, seed: recipe.seed, appearance: recipe.appearance });
  let sources: Source[];
  let parts: Record<string, unknown>;
  let wardrobe: ReturnType<typeof outfitLayers> | undefined;
  if (spec.production === "npc") {
    const avatar = new CharacterAvatarGenerator();
    const npc = new CharacterCustomizationService().generateNpcPreset(recipe.archetype as NpcProfessionArchetypeId, recipe.seed);
    const appearance = { ...npc.appearance, expression: spec.variant.expression ?? "neutral" };
    const equipment = { ...npc.equipment, armor: spec.variant.outfit && spec.variant.outfit!=="palette_swap" ? spec.variant.outfit : npc.equipment.armor,
      armorPrimaryHex: recipe.appearance ?? npc.equipment.armorPrimaryHex };
    parts = { hair: appearance.hairStyle, headwear: equipment.helmet, outfit: equipment.armor, mainHand: equipment.mainHand };
    sources = Array.from({ length: count }, (_, index) =>
      avatar.renderCharacterFrame(appearance, equipment, action, direction, index, count, profile));
    if (spec.variant.outfit) {
      const outfits = Outfit.options.map(armor => ({
        armor,
        frames: normalizedFrames(Array.from({ length: count }, (_, index) =>
          avatar.renderCharacterFrame(appearance, { ...equipment, armor }, action, direction, index, count, profile)), size, spec.palette),
      }));
      wardrobe = outfitLayers(outfits, size);
    }
  } else if (recipe.archetype === "cat") {
    parts = { species: "cat", source: "PixelForge procedural feline" };
    sources = Array.from({ length: count }, (_, index) =>
      catFrame(size, direction, action === "walk" ? index : null, recipe.appearance));
  } else {
    const creatures = new CreatureGenerator();
    parts = { species: recipe.archetype };
    sources = Array.from({ length: count }, (_, index) =>
      creatures.renderCreatureFrame(recipe.archetype as CreatureSpeciesId, action === "walk" ? "move" : "idle",
        direction, index, count, profile, recipe.seed));
    if (recipe.archetype === "timber_wolf" && action === "walk" && (direction === "N" || direction === "S")) {
      sources = sources.map((source, index) => wolfGait(source, index));
      parts.gait = "PixelForge directional paw cycle";
    }
  }
  const metadata = { identity, archetype: spec.archetype, seed: recipe.seed, parts, direction, action, cell: [size, size],
    ...(wardrobe && { outfit: { active: spec.variant.outfit, frames: wardrobe.rects } }) };
  const auxiliary = wardrobe && [{ key: "layers" as const, ...wardrobe.graphic }];
  if (spec.variant.expression) {
    const base = dependencies.find(dependency => dependency.slotId.startsWith(`${spec.key}:`));
    if (!base) throw ppaeIssue("portrait_base_missing");
    const { buffer, anchors } = sources[0]!;
    const head = anchors?.head_top;
    if (!head) throw ppaeIssue("head_anchor_missing");
    const crop = 4 * profile.moduleSize;
    const left = Math.floor(head.texelX - crop / 2), top = Math.floor(head.texelY - profile.moduleSize / 2);
    const height = crop;
    const cut = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const sx = left + Math.floor(x * crop / size), sy = top + Math.floor(y * height / size);
        if (sx < 0 || sy < 0 || sx >= buffer.width || sy >= buffer.height) continue;
        const index = (sy * buffer.width + sx) * 4;
        cut.set(buffer.data.subarray(index, index + 4), (y * size + x) * 4);
      }
    }
    const faceAnchor: Point = [Math.floor(size / 2), Math.floor(size * 3 / 8)];
    return { ...rasterImage(withPalette(cut, spec.palette), size, size), pivot: faceAnchor,
      metadata: { ...metadata, expression: spec.variant.expression, faceAnchor, characterRevisionId: base.revisionId },
      catalog: { family: "portrait", kind: "portrait", payload: { characterRevisionId: base.revisionId, fileId: "prop",
        rect: [0, 0, size, size], logicalSize: [size, size], faceAnchor } } };
  }

  const frames = normalizedFrames(sources, size, spec.palette);
  const first = frames[0]!;
  const pivot = first.pivot;
  if (count === 1) return {
    ...rasterImage(first.pixels, size, size), pivot, auxiliary, metadata: { ...metadata, anchorPoints: first.anchors },
    catalog: { family: "character", kind: "base", payload: { logicalSize: [size, size], groundOrigin: pivot, state: "default",
      predecessorRevisionId: null, views: [{ direction, fileId: "prop", rect: [0, 0, size, size], sourceOffset: [0, 0] }] } },
  };
  if (frames.every(frame => frame.pixels.every((value, index) => value === first.pixels[index]))) {
    throw ppaeIssue("identical_animation_frames");
  }
  const durationMs = spec.variant.frameDurationMs ?? 115;
  const { graphic, rects } = ppaeStrip(frames, size, frames.map((_, index) => `f${index + 1}`), durationMs);
  return { ...graphic, pivot, auxiliary, preview: { kind: "animation", frames: rects, playback: "loop" },
    metadata: { ...metadata, pivot, frames: rects, playback: "loop", totalDurationMs: count * durationMs,
      anchorPoints: frames.map(frame => frame.anchors) },
    catalog: { family: "character", kind: "clip", payload: { rigRevisionId: null, motionRevisionId: null, action,
      state: null, stance: null, direction, logicalSize: [size, size], pivot, margins: { left: 0, top: 0, right: 0, bottom: 0 },
      playback: "loop", events: [], frames: rects.map((frame, index) => ({
        frameId: frame.name, durationMs, layers: [{ partId: "body", fileId: "prop", rect: frame.rect, offset: [0, 0] }],
        sockets: Object.entries(frames[index]!.anchors).filter(([key]) => key === "main_hand" || key === "off_hand")
          .map(([socketId, at]) => ({ socketId, at, hidden: false })), rootOffset: [0, 0],
      })) } } };
}

function outfitLayers(outfits: { armor: string; frames: ReturnType<typeof normalizedFrames> }[], size: number) {
  const base = outfits[0]!.frames;
  const layers = base.flatMap((item, frame) => {
    const skins = outfits.map(outfit => outfit.frames[frame]!);
    const common = new Uint8Array(item.pixels.length);
    const overlays = skins.map(() => new Uint8Array(item.pixels.length));
    for (let pixel = 0; pixel < item.pixels.length; pixel += 4) {
      const rgba = item.pixels.subarray(pixel, pixel + 4);
      const same = skins.every(skin => rgba.every((value, channel) => value === skin.pixels[pixel + channel]));
      if (same) common.set(rgba, pixel);
      else overlays.forEach((layer, index) => layer.set(skins[index]!.pixels.subarray(pixel, pixel + 4), pixel));
    }
    return [{ ...item, name: `f${frame + 1}-body`, pixels: common },
      ...outfits.map((outfit, index) => ({ ...item, name: `f${frame + 1}-${outfit.armor}`, pixels: overlays[index]! }))];
  });
  return ppaeStrip(layers, size, layers.map(layer => layer.name));
}

const environments = { spring: "blossom", summer: "normal", autumn: "autumn", winter: "snowy" } as const;
function renderBotany(spec: AssetSpec, recipe: EnvironmentRecipe): Graphic {
  const size = spec.size;
  const profile = nativeProfile(size);
  let frame;
  if (spec.production === "tree") {
    const nature = new NatureGenerator();
    const family = recipe.archetype as TreeSpeciesId;
    const tree = nature.generateTreeStage(family, "mature", profile, recipe.seed, { envState: environments[spec.variant.season!] });
    [frame] = normalizedFrames([tree], size, spec.palette);
  } else {
    const plant = new FarmingAndCropGenerator().renderCropStage(recipe.archetype as CropSpeciesId, spec.variant.growth!, true, profile);
    [frame] = normalizedFrames([plant], size, spec.palette);
  }
  return { ...rasterImage(frame!.pixels, size, size), pivot: frame!.pivot,
    metadata: { archetype: recipe.archetype, seed: recipe.seed, season: spec.variant.season, growth: spec.variant.growth,
      anchorPoints: frame!.anchors } };
}

function renderBuilding(spec: AssetSpec, recipe: EnvironmentRecipe): Graphic {
  const profile = nativeProfile(spec.size);
  const definition = DEFAULT_STRUCTURE_CATALOG[recipe.archetype!]!;
  const structure = new StructureGenerator().generateStructure({ ...definition,
    wallPrimaryHex: recipe.appearance ?? definition.wallPrimaryHex }, profile, spec.variant.state === "open");
  const floor = { buffer: structure.baseAndWallsBuffer, pivotTexel: structure.pivotTexel };
  const roof = { buffer: structure.roofOverlayBuffer, pivotTexel: structure.pivotTexel };
  const [walls, canopy] = normalizedFrames([floor, roof], spec.size, spec.palette);
  const pixels = walls!.pixels.slice();
  for (let offset = 0; offset < pixels.length; offset += 4) {
    if (canopy!.pixels[offset + 3]) pixels.set(canopy!.pixels.subarray(offset, offset + 4), offset);
  }
  const { graphic, rects } = ppaeStrip([{ ...walls!, pixels }, walls!, canopy!], spec.size, ["composite", "walls", "roof"]);
  return { ...graphic, pivot: walls!.pivot, preview: { kind: "layers", frames: rects },
    metadata: { pivot: walls!.pivot, footprintTiles: [definition.widthInTiles, definition.heightInTiles],
      collisionUnitsPerTile: 16, collisionRects: structure.wallCollisionRects, door: structure.doorCollisionRect,
      roofOcclusionFootprint: structure.roofOcclusionFootprint, layers: rects } };
}

function renderInterior(spec: AssetSpec, recipe: EnvironmentRecipe): Graphic {
  const definition = interiorKinds[recipe.archetype as keyof typeof interiorKinds];
  const profile = DEFAULT_STYLE_PROFILES["micro-4x4"];
  const result = new InteriorGenerator().renderInterior(definition, profile);
  const tileTexels = Math.floor(spec.size / Math.max(definition.widthInTiles, definition.heightInTiles));
  const width = definition.widthInTiles * tileTexels, height = definition.heightInTiles * tileTexels;
  const pixels = new Uint8Array(width * height * 4);
  const native = result.roomBuffer;
  const scale = tileTexels / profile.canonicalTileTexels;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = (Math.floor(y / scale) * native.width + Math.floor(x / scale)) * 4;
      pixels.set(native.data.subarray(index, index + 4), (y * width + x) * 4);
    }
  }
  const lightSources = result.lightSourcePositionsTexel.map(({ id, texelX, texelY, radiusTexels }) => ({
    id, texelX: Math.floor(texelX * scale), texelY: Math.floor(texelY * scale), radiusTexels: Math.round(radiusTexels * scale),
  }));
  return { ...rasterImage(withPalette(pixels, spec.palette), width, height, { allowOpaque: true }),
    metadata: { footprintTiles: [definition.widthInTiles, definition.heightInTiles], tileTexels,
      collisionUnitsPerTile: 16, collisionRects: result.collisionRects, walkability: result.walkabilityGrid,
      furniture: definition.furniture, lightSources } };
}

function renderTerrain(spec: AssetSpec, recipe: EnvironmentRecipe): Graphic {
  const material = recipe.archetype as TerrainMaterialId;
  const profile: ArtStyleProfile = { ...nativeProfile(spec.size), canonicalTileTexels: spec.size === 64 ? 64 : 32 };
  const { data, width, height } = new TerrainAutotiler().generateSeamlessBaseTile(material, profile, recipe.seed % 16);
  const pixels = withPalette(Uint8Array.from(data), spec.palette);
  const axis = (horizontal: boolean) => {
    const delta = (x: number, y: number) => [0, 1, 2, 3].reduce((sum, channel) =>
      sum + Math.abs(pixels[x * 4 + channel]! - pixels[y * 4 + channel]!), 0);
    let edge = 0, interior = 0;
    for (let line = 0; line < width; line++) {
      const first = horizontal ? line * width : line;
      const step = horizontal ? 1 : width;
      edge += delta(first, first + (width - 1) * step);
      for (let pos = 1; pos < width; pos++) interior += delta(first + (pos - 1) * step, first + pos * step);
    }
    return { seamDelta: edge / (width * 4), interiorDelta: interior / (width * (width - 1) * 4), passed: edge === 0 };
  };
  const x = axis(true), y = axis(false);
  if (!x.passed || !y.passed) throw ppaeIssue("texture_seams");
  const rect: [number, number, number, number] = [0, 0, width, height];
  const seamReport = { method: "exact-edge", threshold: 0, x, y };
  return { ...rasterImage(pixels, width, height, { allowOpaque: true }), preview: { kind: "tiles", frames: [{ name: "tile", rect }] },
    metadata: { material, seamReport, walkable: TERRAIN_MATERIALS[material].walkable },
    catalog: { family: "texture", kind: "material", payload: { fileId: "prop", rect, logicalSize: [width, height],
      material, repeatAxes: { x: true, y: true }, seamReport } } };
}

function renderFurniture(spec: AssetSpec, recipe: EnvironmentRecipe): Graphic {
  const profile = DEFAULT_STYLE_PROFILES["classic-8x8"];
  const tile = profile.canonicalTileTexels;
  const kind = recipe.archetype as FurnitureKind;
  const widthTiles = kind === "dining_table" ? 2 : 1;
  const room = { ...DEFAULT_COTTAGE_INTERIOR, widthInTiles: 4, heightInTiles: 3, exitDoorTileX: 1, exitDoorTileY: 2,
    floorMaterialHex: "#ff00ff", floorAccentHex: "#00ff00" };
  const generator = new InteriorGenerator();
  const base = generator.renderInterior({ ...room, furniture: [] }, profile).roomBuffer;
  const furnished = generator.renderInterior({ ...room, furniture: [
    { id: "furniture", kind, tileX: 1, tileY: 1, widthTiles, heightTiles: 1, collidable: true },
  ] }, profile).roomBuffer;
  const buffer = new PixelBuffer(widthTiles * tile, tile);
  for (let y = 0; y < buffer.height; y++) {
    for (let x = 0; x < buffer.width; x++) {
      const index = ((y + tile) * furnished.width + x + tile) * 4;
      const pixel = furnished.data.subarray(index, index + 4);
      if (pixel.some((channel, i) => channel !== base.data[index + i])) buffer.data.set(pixel, (y * buffer.width + x) * 4);
    }
  }
  const [frame] = normalizedFrames([{ buffer, pivotTexel: [Math.floor(buffer.width / 2), buffer.height - 2] }], spec.size, spec.palette);
  return { ...rasterImage(frame!.pixels, spec.size, spec.size), pivot: frame!.pivot,
    metadata: { archetype: kind, footprintTiles: [widthTiles, 1], collisionUnitsPerTile: 16,
      collisionRects: [{ x: 0, y: 0, width: widthTiles * 16, height: 16 }], anchorPoints: frame!.anchors } };
}

export function renderPpae(input: unknown, spec: AssetSpec, dependencies: readonly (SlotOutput & { slotId: string })[] = []): Graphic {
  const recipe = preparePpae(spec);
  if (!input || typeof input !== "object" || canonicalDigest(input) !== canonicalDigest(recipe)) throw ppaeIssue("recipe_mismatch");
  switch (spec.production) {
    case "npc": case "creature": return renderCharacter(spec, recipe, dependencies);
    case "tree": case "crop": return renderBotany(spec, recipe);
    case "building": return renderBuilding(spec, recipe);
    case "interior": return renderInterior(spec, recipe);
    case "furniture": return renderFurniture(spec, recipe);
    case "terrain-texture": return renderTerrain(spec, recipe);
    default: throw ppaeIssue("unsupported_profile");
  }
}

export const ppaeEngine: AssetEngine = {
  id: "ppae", version: PPAE_VERSION, capabilities: () => capabilities, supports,
  estimate: () => ({ modelRuns: 0, outputBytes: 64 * 1024 }),
  prepare: async spec => preparePpae(spec),
  generate: (recipe, spec, context) => renderPpae(recipe, spec, context.dependencies),
  inspect: ({ foreground, paletteColors }) => ({ foreground, paletteColors }),
};

function mapObjectSource(spec: AssetSpec): AssetSpec {
  return spec.production === "map-cottage" ? { ...spec, production: "building", archetype: "village_cottage_01" }
    : { ...spec, production: "tree", archetype: "oak", variant: { ...spec.variant, season: spec.variant.season ?? "summer" } };
}

export const ppaeMapObjects: AssetEngine = {
  ...ppaeEngine,
  version: `${PPAE_VERSION}+farm.1`,
  capabilities: () => [
    { profile: "environment", form: "still", production: "map-cottage", sizes: [64] },
    { profile: "environment", form: "still", production: "map-tree", sizes: [32] },
  ],
  supports: spec => spec.profile === "environment" && spec.form === "still" &&
    (spec.production === "map-cottage" && spec.size === 64 && (!spec.archetype || spec.archetype === "village_cottage_01") ||
     spec.production === "map-tree" && spec.size === 32 && (!spec.archetype || spec.archetype === "oak")),
  prepare: async spec => preparePpae(mapObjectSource(spec)),
  generate(recipe, spec) {
    const image = renderPpae(recipe, mapObjectSource(spec));
    const size = spec.size;
    const rect: [number, number, number, number] = [0, 0, size, size];
    const footprintCells = spec.production === "map-cottage" ? image.metadata!.footprintTiles as Point : [1, 1] as Point;
    const door = image.metadata?.door as { x: number } | undefined;
    const supportPoint: Point = [image.pivot[0]!, image.pivot[1]!];
    return { ...image, metadata: { ...image.metadata, rect, footprintCells, supportPoint,
      ...(door && { doorOffset: Math.floor(door.x / 16) }) },
    catalog: { family: "map", kind: "object", payload: { projection: "three_quarter", fileId: "prop", rect, logicalSize: [size, size],
      supportPoint, footprintCells, collision: [[supportPoint[0] - 2, supportPoint[1] - 3, 4, 3]],
      occlusionAboveY: supportPoint[1] } } };
  },
};

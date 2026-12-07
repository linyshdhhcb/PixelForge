import { decode } from "fast-png";
import { z } from "zod";
import type { AssetSpec, PreviewFrame, SlotOutput } from "@/contracts/asset-plan";
import { FarmLayout } from "@/contracts/farm-layout";
import { GridPoint, Id, Rect } from "@/contracts/common";
import { TilemapPayload, type MapPlacement } from "@/contracts/world";
import type { DrawOp } from "@/contracts/pixelbolt-recipe";
import { canonicalDigest } from "@/domain/canonical-json";
import { FARM_WFC, FarmConstraint, solveFarm, type Cell } from "@/domain/production/farm-solver";
import { readPngInfo } from "@/lib/media/png";
import { DomainFailure } from "../../../errors";
import type { AssetEngine, RenderContext } from "../registry";
import { rasterImage, renderPixelFrames } from "../pixelbolt/pixelbolt";

type Source = SlotOutput & { slotId: string };
type Raster = { data: Uint8Array; width: number; height: number };
const tileSize = 16;
const sourceMeta = z.discriminatedUnion("type", [
  z.object({ type: z.literal("farm-shore"), tiles: z.array(z.object({ mask: z.int().min(0).max(15), rect: Rect, tileKey: Id })).length(16) }),
  z.object({ type: z.literal("map-cottage"), rect: Rect, footprintCells: z.tuple([z.literal(5), z.literal(4)]),
    supportPoint: GridPoint, doorOffset: z.int().min(0).max(4) }),
  z.object({ type: z.literal("map-tree"), rect: Rect, footprintCells: z.tuple([z.literal(1), z.literal(1)]), supportPoint: GridPoint }),
]);

function invalid(reason: string, info?: Record<string, unknown>): never {
  throw new DomainFailure("validation_failed", "Farm map failed layout validation", { reason, ...info });
}

function hash(bytes: Uint8Array) {
  return new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
}

function canvas(width: number, height: number): Raster {
  return { data: new Uint8Array(width * height * 4), width, height };
}

function draw(dest: Raster, src: Raster, [left, top, w, h]: Rect, [x, y]: Cell) {
  if (left < 0 || top < 0 || left + w > src.width || top + h > src.height ||
      x < 0 || y < 0 || x + w > dest.width || y + h > dest.height) invalid("raster_outside_layout", { cell: [x, y] });
  for (let row = 0; row < h; row++) {
    for (let col = 0; col < w; col++) {
      const begin = ((top + row) * src.width + left + col) * 4, end = ((y + row) * dest.width + x + col) * 4;
      const alpha = src.data[begin + 3]!;
      if (!alpha) continue;
      if (alpha === 255 || dest.data[end + 3] === 0) {
        dest.data.set(src.data.subarray(begin, begin + 4), end);
        continue;
      }
      const a = alpha / 255, weight = (dest.data[end + 3]! / 255) * (1 - a);
      const coverage = a + weight;
      for (let c = 0; c < 3; c++) dest.data[end + c] = Math.round((src.data[begin + c]! * a + dest.data[end + c]! * weight) / coverage);
      dest.data[end + 3] = Math.round(coverage * 255);
    }
  }
}

async function material(ctx: RenderContext, source: Source) {
  const [png, bytes] = await Promise.all([ctx.readDependency(source.slotId, "png"), ctx.readDependency(source.slotId, "json")]);
  if (hash(png) !== source.sha256 || hash(bytes) !== source.metadataSha256) invalid("source_hash_mismatch", { slot: source.slotId });
  const info = readPngInfo(png);
  if (!info || info.width > 512 || info.height > 256 || info.colorType !== 6 || info.bitDepth !== 8) invalid("invalid_source_png");
  const result = sourceMeta.safeParse(JSON.parse(new TextDecoder().decode(bytes)));
  if (!result.success) invalid("invalid_component_schema", { slot: source.slotId });
  const { width, height, data, channels } = decode(png);
  if (channels !== 4 || !(data instanceof Uint8Array)) invalid("incompatible_rgba_source");
  return { source, meta: result.data, raster: { width, height, data } };
}

function roadTiles(spec: AssetSpec) {
  const frames = Array.from({ length: 16 }, (_, mask) => {
    const ops: DrawOp[] = [];
    const paint = (x: number, y: number, w: number, h: number, color: string) => ops.push({ op: "rect", x, y, w, h, color });
    for (const [color, edge, width] of [["#886144", 4, 8], ["#c89963", 5, 6]] as const) {
      paint(edge, edge, width, width, color);
      if (mask & 1) paint(0, edge, 8, width, color);
      if (mask & 2) paint(edge, 8, width, 8, color);
      if (mask & 4) paint(8, edge, 8, width, color);
      if (mask & 8) paint(edge, 0, width, 8, color);
    }
    paint(6, 7, 2, 1, "#ddae72");
    paint(9, 9, 1, 1, "#a77952");
    return { name: `road-${mask}`, ops };
  });
  return renderPixelFrames(tileSize, frames, spec.palette).map(pixels => ({
    data: new Uint8Array(pixels), width: tileSize, height: tileSize,
  }));
}

const cell = z.tuple([z.int().nonnegative(), z.int().nonnegative()]);
const previousLayout = z.object({
  layout: FarmLayout, seed: z.int().nonnegative(), road: z.array(cell), masks: z.array(z.int().min(0).max(15)),
  trees: z.array(cell), sourceAssets: z.array(z.object({ revisionId: Id })),
});

export const farmMapEngine: AssetEngine = {
  id: "wfc", version: FARM_WFC,
  capabilities: () => [{ profile: "map", form: "layout", production: "farm-map", sizes: [16] }],
  supports: spec => spec.profile === "map" && spec.form === "layout" && spec.production === "farm-map" && spec.size === tileSize &&
    spec.variant.key === "default" && Boolean(spec.layout),
  estimate: () => ({ modelRuns: 0, outputBytes: 320 * 1024 }),
  async prepare(spec) {
    return { layout: spec.layout, seed: spec.seed ?? Number.parseInt(canonicalDigest({ asset: spec.key }).slice(0, 8), 16) };
  },
  async generate(prepared, spec, ctx) {
    const recipe = z.object({ layout: FarmLayout, seed: z.int().min(0).max(0xffffffff) }).parse(prepared);
    const { layout, seed } = recipe;
    const deps = await Promise.all(ctx.dependencies.map(source => material(ctx, source)));
    const shore = deps.find(item => item.meta.type === "farm-shore");
    const cottage = deps.find(item => item.meta.type === "map-cottage");
    const tree = deps.find(item => item.meta.type === "map-tree");
    if (deps.length !== 3 || shore?.meta.type !== "farm-shore" || cottage?.meta.type !== "map-cottage" || tree?.meta.type !== "map-tree") {
      invalid("invalid_farm_components");
    }
    const cottageMeta = cottage.meta;
    const treeMeta = tree.meta;
    const byMask = new Map(shore.meta.tiles.map(tile => [tile.mask, tile]));
    if (byMask.size !== 16 || shore.meta.tiles.some(tile => tile.rect[2] !== tileSize || tile.rect[3] !== tileSize)) invalid("incomplete_shoreline_atlas");
    const sourceAssets = [shore, cottage, tree].map(({ source, meta }) => ({
      key: meta.type, revisionId: source.revisionId, sha256: source.sha256, slotId: source.slotId,
    }));
    let base: z.infer<typeof previousLayout> | undefined;
    if (layout.repair) {
      const [x, y, w, h] = layout.repair;
      const reference = await ctx.readPreviousMetadata?.();
      const parsed = reference && previousLayout.safeParse(JSON.parse(new TextDecoder().decode(reference)));
      if (!parsed || !parsed.success) invalid("repair_requires_approved_previous_map");
      base = parsed.data;
      if (base.layout.columns !== layout.columns || base.layout.rows !== layout.rows || base.layout.waterSide !== layout.waterSide ||
          base.seed !== seed || canonicalDigest(base.sourceAssets.map(item => item.revisionId)) !== canonicalDigest(sourceAssets.map(item => item.revisionId))) {
        invalid("repair_changed_fixed_map_inputs");
      }
      const outside = ([cx, cy]: Cell) => cx < x || cx >= x + w || cy < y || cy >= y + h;
      const exterior = (config: FarmLayout) => ({
        blocked: config.blocked.filter(outside).map(cell => cell.join(",")).sort(),
        pins: config.pins.filter(pin => outside(pin.cell)).map(pin => `${pin.cell.join(",")}:${pin.terrain}`).sort(),
      });
      if (canonicalDigest(exterior(base.layout)) !== canonicalDigest(exterior(layout))) {
        invalid("repair_changes_outside_area", { cells: [[x, y]], repair: layout.repair });
      }
    }
    let world;
    try {
      world = solveFarm(layout, seed, cottageMeta.footprintCells, cottageMeta.doorOffset, base);
    } catch (error) {
      if (error instanceof FarmConstraint) invalid(error.reason, { cells: error.cells, attempts: error.attempts, repair: layout.repair });
      throw error;
    }
    const { columns: cols, rows } = layout;
    const size: Cell = [cols, rows], width = cols * tileSize, height = rows * tileSize;
    const ground = canvas(width, height), road = canvas(width, height), objectLayer = canvas(width, height);
    const roads = roadTiles(spec), atlas = canvas(8 * tileSize, 4 * tileSize);
    const atlasTiles = Array.from({ length: 32 }, (_, i) => {
      const mask = i % 16;
      const rect: Rect = [i % 8 * tileSize, Math.floor(i / 8) * tileSize, tileSize, tileSize];
      const entry = byMask.get(mask)!;
      if (i < 16) draw(atlas, shore.raster, entry.rect, [rect[0], rect[1]]);
      else draw(atlas, roads[mask]!, [0, 0, tileSize, tileSize], [rect[0], rect[1]]);
      return { key: i < 16 ? entry.tileKey : `road-${mask}`, mask, layer: i < 16 ? "terrain" : "roads", rect };
    });
    const terrainKeys = world.masks.map((mask, i) => {
      const x = i % cols * tileSize, y = Math.floor(i / cols) * tileSize;
      const key = atlasTiles[mask]!;
      draw(ground, atlas, key.rect, [x, y]);
      if (world.roadMasks[i]) draw(road, atlas, atlasTiles[16 + world.roadMasks[i]!]!.rect, [x, y]);
      return key.key;
    });
    const placements = [
      { loaded: cottage, meta: cottageMeta, label: "Farm cottage", id: "cottage", cell: world.building },
      ...world.trees.map((cell, index) => ({ loaded: tree, meta: treeMeta, label: "Oak", id: `oak-${index + 1}`, cell })),
    ].map(item => {
      const [w, h] = item.meta.footprintCells;
      const px: Cell = [(item.cell[0] + w / 2) * tileSize, (item.cell[1] + h) * tileSize];
      const offset: Cell = [px[0] - item.meta.supportPoint[0], px[1] - item.meta.supportPoint[1]];
      return { ...item, offset, depth: px[1], mapRef: { objectId: item.id, objectRevisionId: item.loaded.source.revisionId,
        pieceKey: null, cell: item.cell, offsetPx: [0, h * tileSize / 2], label: item.label } satisfies MapPlacement };
    }).sort((a, b) => a.depth - b.depth || a.cell[0] - b.cell[0]);
    for (const item of placements) draw(objectLayer, item.loaded.raster, item.meta.rect, item.offset);
    const composite = { ...ground, data: ground.data.slice() };
    for (const layer of [road, objectLayer]) draw(composite, layer, [0, 0, width, height], [0, 0]);
    const sheet = canvas(width * 4, height);
    const frames = [["composite", composite], ["terrain", ground], ["roads", road], ["objects", objectLayer]].map(([name, layer], i) => {
      draw(sheet, layer as Raster, [0, 0, width, height], [width * i, 0]);
      return { name: name as string, rect: [width * i, 0, width, height] } satisfies PreviewFrame;
    });
    const entranceSide = world.entrance[1] === rows - 1 ? "S" : world.entrance[1] === 0 ? "N" : world.entrance[0] === 0 ? "W" : "E";
    const payload = TilemapPayload.parse({
      projection: "top_down", size, cellSize: [tileSize, tileSize], seed, units: { cell: "cell", offset: "px", polygon: "px" },
      terrain: { mode: "corner", rule: "corner-v1", tilesetRevisionId: shore.source.revisionId,
        vertices: world.vertices, walkable: [true, false], overrides: [], resolved: terrainKeys },
      objects: placements.map(item => item.mapRef), collisions: [{ collisionId: "occupied", kind: "cells", cells: world.collision }],
      regions: [{ regionId: "cottage-approach", kind: "area", name: "Cottage approach", rect: [...world.goal, 1, 1] }],
      entrances: [{ entranceId: "entry", name: "Farm entrance", cell: world.entrance, side: entranceSide },
        { entranceId: "cottage-door", name: "Cottage door", cell: world.goal, side: "S" }],
      passages: [{ from: "entry", to: "cottage-door" }],
      generatedLayers: { image: { fileId: "prop", rect: [0, 0, width, height] },
        atlas: { fileId: "atlas", rect: [0, 0, atlas.width, atlas.height] },
        layers: { fileId: "layers", rect: [0, 0, sheet.width, sheet.height] }, roadMasks: world.roadMasks },
    });
    return {
      ...rasterImage(composite.data, width, height, { allowOpaque: true }),
      preview: { kind: "layers", frames },
      auxiliary: [
        { key: "atlas", ...rasterImage(atlas.data, atlas.width, atlas.height, { allowOpaque: true }) },
        { key: "layers", ...rasterImage(sheet.data, sheet.width, sheet.height, { allowOpaque: true }) },
      ],
      metadata: { ...world, layout, seed, sourceAssets, tilemap: payload, atlasTiles, origin: [0, 0], depthOrder: placements.map(p => p.id) },
      catalog: { family: "map", kind: "tilemap", payload },
    };
  },
  inspect: ({ foreground, paletteColors }) => ({ foreground, paletteColors }),
};

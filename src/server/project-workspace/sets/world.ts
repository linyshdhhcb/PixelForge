import { decode } from "fast-png";
import type { AssetSpec, SlotOutput } from "@/contracts/asset-plan";
import type { GroundInput, Binding } from "@/contracts/revision-sets";
import { MapObjectPayload, TilemapPayload } from "@/contracts/world";
import { canonicalDigest } from "@/domain/canonical-json";
import { digest } from "../../generation/engines/review/evidence";
import type { Graphic } from "../../generation/engines/pixelbolt/pixelbolt";
import { rasterImage } from "../../generation/engines/pixelbolt/pixelbolt";
import type { PrepareContext } from "../../generation/engines/registry";
import { planAgentMap, renderAgentMap, validateMapInputs } from "../../generation/engines/map/agent-map";
import { getRevision, type RevisionView } from "../../catalog/assets";
import type { HandlerContext, WorkerDeps } from "../../jobs/context";
import { invariant, type Report } from "./graph";

export async function read(ctx: WorkerDeps, r: RevisionView, key: string) {
  const f = r.files.find((f) => f.fileKey === key);
  invariant(f, "missing_set_file");
  const b = await ctx.blobs.read(f.sha256);
  invariant(digest(b) === f.sha256 && b.length === f.bytes, "set_file_hash");
  return b;
}
export function design(input: GroundInput, source: RevisionView, map: boolean): AssetSpec {
  const { palette, styleGuide } = (source.technicalReport as Report).spec;
  const name = map ? input.map : input.terrain;
  const door = input.objects.find((o) => o.door !== undefined);
  const instruction = door
    ? "Place the building binding-" +
      input.objects.indexOf(door) +
      " at cottage, and end the road immediately below that footprint, at x = cottage x + " +
      door.door +
      ", y = cottage y + " +
      door.footprint[1] +
      ". Allow sprite overhang above and beside every footprint."
    : "";
  return {
    name,
    key: map ? "layout" : "terrain",
    profile: map ? "map" : "tile",
    form: map ? "layout" : "tile",
    production: map ? "farm-map" : "autotile",
    size: input.tile,
    palette,
    styleGuide,
    variant: { key: "default", label: name },
    description: input.brief + (map ? " " + instruction : ""),
    ...(map && { layout: input.layout }),
  };
}
export async function binding(ctx: WorkerDeps, r: RevisionView, b: Binding, i: number, tile: number) {
  const report = r.technicalReport as Report;
  invariant(report.spec.form === "still" && report.spec.profile === "environment", "invalid_object_origin");
  const image = decode(await read(ctx, r, "prop")),
    w = image.width,
    h = image.height;
  const [x, y] = b.anchor,
    [cols, rows] = b.footprint;
  invariant(
    image.channels === 4 &&
      image.data instanceof Uint8Array &&
      x <= w &&
      y <= h &&
      b.occlusionAboveY <= y &&
      cols * tile <= w &&
      rows * tile <= h &&
      (b.door === undefined || b.door < cols),
    "invalid_object_bounds",
  );
  const mapObject = MapObjectPayload.parse({
    projection: "top_down",
    fileId: "prop",
    rect: [0, 0, w, h],
    logicalSize: [w, h],
    supportPoint: b.anchor,
    footprintCells: b.footprint,
    collision: [[x - (cols * tile) / 2, y - rows * tile, cols * tile, rows * tile]],
    occlusionAboveY: b.occlusionAboveY,
  });
  const graphic: Graphic = {
    ...rasterImage(image.data, w, h),
    catalog: { family: "map", kind: "object", payload: mapObject },
    metadata: { source: "placement-binding/1", revisionId: r.id, mapObject },
  };
  invariant(digest(graphic.png) === r.files.find((f) => f.fileKey === "prop")!.sha256, "adapter_changed_pixels");
  return {
    graphic,
    spec: { ...report.spec, key: "binding-" + i, production: "map-object" as const },
    recipe: { type: "placement-binding/1", binding: b, source: r.id },
  };
}
export function topology(payload: unknown) {
  const m = TilemapPayload.parse(payload);
  return canonicalDigest({ ...m, objects: m.objects.map(({ objectRevisionId, ...o }) => o) });
}
export async function world(
  ctx: HandlerContext,
  config: PrepareContext,
  spec: AssetSpec,
  origins: string[],
  input: GroundInput,
  make: (f: () => Promise<unknown>) => Promise<unknown>,
  old?: RevisionView,
) {
  const dependencies: (SlotOutput & { slotId: string })[] = [],
    bytes = new Map<string, { json: Uint8Array; png: Uint8Array }>();
  for (const [i, id] of origins.entries()) {
    const r = getRevision(ctx.db, ctx.job.project_id, id);
    const png = await read(ctx, r, "prop"),
      json = await read(ctx, r, "metadata"),
      { width, height } = decode(png);
    const slotId = i ? "binding-" + (i - 1) : "terrain";
    const title = i ? (r.technicalReport as Report).spec.name : input.terrain;
    dependencies.push({
      assetId: r.assetId,
      revisionId: id,
      slotId,
      title,
      fileId: r.files.find((f) => f.fileKey === "prop")!.id,
      width,
      height,
      sha256: digest(png),
      bytes: png.length,
      metadataSha256: digest(json),
    });
    bytes.set(slotId, { json, png });
  }
  const prepare = {
    ...config,
    dependencies,
    readDependencyMetadata: async (id: string) => JSON.parse(new TextDecoder().decode(bytes.get(id)!.json)),
  };
  await validateMapInputs(spec, prepare);
  function checkDoors(payload: unknown) {
    const m = TilemapPayload.parse(payload);
    input.objects.forEach((b, i) => {
      if (b.door === undefined) return;
      const placed = m.objects.find((o) => o.objectRevisionId === origins[i + 1]),
        goal = m.entrances.find((e) => e.entranceId === "goal");
      invariant(
        placed &&
          goal &&
          goal.cell[0] === placed.cell[0] + b.door &&
          goal.cell[1] === placed.cell[1] + b.footprint[1] &&
          (!input.layout.cottage || canonicalDigest(placed.cell) === canonicalDigest(input.layout.cottage)),
        "door_unreachable",
      );
    });
  }
  const render = (recipe: unknown) =>
    renderAgentMap(recipe, spec, {
      dependencies,
      signal: ctx.signal,
      workDir: ctx.workDir,
      readDependency: async (id, f) => bytes.get(id)![f],
    });
  const recipe = old
    ? (old.technicalReport as Report).recipe
    : await make(async () => {
        const draft = await planAgentMap(spec, prepare);
        checkDoors((await render(draft)).catalog!.payload);
        return draft;
      });
  const graphic = await render(recipe);
  checkDoors(graphic.catalog!.payload);
  const layout = topology(graphic.catalog!.payload);
  if (old)
    invariant(
      topology(old.payload) === layout && old.files.find((f) => f.fileKey === "prop")!.sha256 !== digest(graphic.png),
      "map_layout_or_visibility",
    );
  return { graphic, spec, recipe, proof: { layout } };
}

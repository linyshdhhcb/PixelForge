import { decode } from "fast-png";
import { canonicalDigest } from "@/domain/canonical-json";
import { TilemapPayload, MapObjectPayload } from "@/contracts/world";
import { SceneLayerPlacement } from "@/contracts/scenes";
import {
  SceneClip,
  type SceneSnapshot,
  type SceneMotion,
  type SceneSource,
  type Point,
} from "@/contracts/scene-preview";
import { resolveClosure } from "../../export/package";
import { getRevision } from "../../catalog/assets";
import { DomainFailure } from "../../errors";
import type { WorkerDeps } from "../../jobs/context";
import { head, row, manifest } from "../sets/store";
import { inventory, invariant, type Report } from "../sets/graph";
import { read, topology } from "../sets/world";
import { Recipe } from "../../generation/engines/identity/contract";

export async function sceneSnapshot(
  ctx: WorkerDeps,
  p: string,
  query: { setId?: string; interaction?: string; candidate?: "1" },
) {
  const { db } = ctx,
    current = head(db, p);
  const id = query.setId ?? current.id;
  if (!id) throw new DomainFailure("not_found", "No registered scene.");
  const r = row(db, p, id),
    m = manifest(r);
  const versions = db
    .all<{ id: string; number: number; published: number }>(
      `SELECT s.id,ROW_NUMBER() OVER (ORDER BY s.rowid) AS number,EXISTS(SELECT 1 FROM revision_set_actions a WHERE a.project_id=:p AND a.active_id=s.id) AS published FROM revision_sets s WHERE s.project_id=:p AND s.manifest_json IS NOT NULL ORDER BY s.rowid`,
      { p },
    )
    .map((v) => ({ id: v.id, number: v.number, current: v.id === current.id, candidate: !v.published }));
  const candidate = versions.find((v) => v.id === id)?.candidate;
  invariant(
    candidate !== undefined && (!candidate || (query.candidate === "1" && query.setId === id)),
    "explicit_candidate_required",
  );
  const ids = m.entries.map((e) => e.id);
  invariant(inventory(db, p, ids).source === m.source, "changed_references");
  const closure = resolveClosure(db, p, ids);
  invariant(
    closure.problems.every(
      (problem) => candidate && problem.code === "not_approved" && ids.includes(problem.revisionId),
    ) && closure.revisionIds.every((i) => ids.includes(i)),
    "unavailable_source",
  );
  const entries = m.entries.map((e) => {
    const rev = getRevision(db, p, e.id);
    invariant(rev.status === "approved" || (candidate && rev.status === "candidate"), "invalid_scene_source");
    return { e, rev, t: rev.technicalReport as Report };
  });
  type Origin = (typeof entries)[number];
  function byId(id: string) {
    const origin = entries.find((n) => n.e.id === id);
    invariant(origin, "foreign_source");
    return origin;
  }
  let checked = 0;
  async function image({ e, rev, t }: Origin, key = "prop"): Promise<SceneSource> {
    const f = e.files.find((f) => f.fileKey === key);
    invariant(f?.mime === "image/png", "missing_scene_image");
    const bytes = await read(ctx, rev, key);
    const png = decode(bytes);
    invariant(png.width > 0 && png.height > 0 && png.channels === 4, "invalid_rgba");
    checked++;
    const origin = t as Report & { planId?: string };
    const base = rev.predecessorId
      ? (getRevision(db, p, rev.predecessorId).technicalReport as { planId?: string } | null)
      : null;
    return {
      revisionId: rev.id,
      fileId: f.id,
      assetId: e.assetId,
      sha256: f.sha256,
      size: [png.width, png.height],
      title: e.name,
      slot: e.slot,
      ...((origin.planId || base?.planId) && { planId: origin.planId ?? base?.planId }),
    };
  }
  async function motion(origin: Origin): Promise<SceneMotion> {
    const meta = SceneClip.parse(JSON.parse(new TextDecoder().decode(await read(ctx, origin.rev, "metadata"))));
    const src = await image(origin),
      [, , width, height] = meta.preview.frames[0]!.rect;
    for (const {
      rect: [x, y, w, h],
    } of meta.preview.frames)
      invariant(w === width && h === height && x + w <= src.size[0] && y + h <= src.size[1], "frame_bounds");
    const pivot: Point = meta.pivot ?? [Math.floor(width / 2), 0];
    invariant(pivot[0] <= width && pivot[1] <= height, "invalid_attach");
    return { ...src, ...meta.preview, pivot };
  }
  const layout = entries.find((n) => n.t?.spec?.form === "layout" && n.t.spec.production === "farm-map");
  invariant(layout, "missing_layout");
  const map = TilemapPayload.parse(layout.rev.payload),
    [cols, rows] = map.size,
    [tile, tileH] = map.cellSize;
  invariant(tile === tileH && map.generatedLayers && map.terrain.mode === "corner", "missing_map_planes");
  const board = await image(layout, "layers"),
    w = cols * tile,
    h = rows * tile;
  invariant(board.size[0] === 4 * w && board.size[1] === h, "missing_map_planes");
  const center = ([x, y]: Point): Point => [Math.floor((x + 0.5) * tile), Math.floor((y + 0.5) * tile)];
  const entry = map.entrances.find((a) => a.entranceId === "entry"),
    goal = map.entrances.find((a) => a.entranceId === "goal");
  invariant(entry && goal, "no_route");
  const blocked = map.collisions.flatMap((c) => (c.kind === "cells" ? c.cells : []));
  const objects: SceneSnapshot["objects"] = [];
  for (const [i, placed] of map.objects.entries()) {
    invariant(placed.objectRevisionId, "missing_object");
    const adapter = byId(placed.objectRevisionId),
      o = MapObjectPayload.parse(adapter.rev.payload);
    const source = (adapter.t.recipe as { source: string }).source;
    const binding = m.ground.objects.find((b) => b.revisionId === source);
    invariant(
      binding && m.links.some((l) => l.from === adapter.e.id && l.to === source && l.type === "structure"),
      "missing_binding",
    );
    const img = await image(byId(source));
    invariant(
      img.sha256 === adapter.e.files.find((f) => f.fileKey === "prop")?.sha256 &&
        img.size[0] === o.logicalSize[0] &&
        img.size[1] === o.logicalSize[1] &&
        o.occlusionAboveY !== null,
      "object_bounds",
    );
    const foot: Point = [
      (placed.cell[0] + o.footprintCells[0] / 2) * tile,
      (placed.cell[1] + o.footprintCells[1]) * tile,
    ];
    const offset: Point = [foot[0] - o.supportPoint[0], foot[1] - o.supportPoint[1]];
    SceneLayerPlacement.parse({
      layerId: "object-" + i,
      name: img.title.slice(0, 64),
      layerRevisionId: adapter.e.id,
      offset,
      parallax: { x: 1, y: 1 },
      repeat: { x: false, y: false },
    });
    invariant(
      offset[0] >= 0 && offset[1] >= 0 && offset[0] + img.size[0] <= w && offset[1] + img.size[1] <= h,
      "object_bounds",
    );
    objects.push({
      ...img,
      binding: adapter.e.id,
      foot,
      offset,
      door: binding.door !== undefined,
      occlusion: offset[1] + o.occlusionAboveY,
    });
  }
  const door = objects.find((o) => o.door);
  invariant(door, "no_interaction_anchor");
  const props = entries.filter((o) => o.t?.spec?.profile === "prop" && o.t.spec.form === "clip");
  const selected = query.interaction ? props.find((e) => e.e.id === query.interaction) : props[0];
  const effect = entries.find(
    (o) => o.t?.spec?.profile === "effect" && o.t.spec.form === "clip" && o.t.spec.variant.effectStage === "impact",
  );
  invariant(selected && effect, "no_action_source");
  const moves = {} as SceneSnapshot["moves"];
  let identity = "";
  for (const o of entries) {
    if (!o.t?.spec?.character || (o.t.spec.character.role === "wardrobe" && !m.activeActions[o.e.slot])) continue;
    const source = byId(m.activeActions[o.e.slot] ?? o.e.id),
      recipe = Recipe.parse(source.t.recipe);
    invariant(!identity || identity === recipe.identity, "mixed_identity");
    identity = recipe.identity;
    const key = (recipe.direction + "-" + recipe.action) as keyof typeof moves;
    invariant(!moves[key], "ambiguous_action");
    moves[key] = await motion(source);
  }
  for (const dir of ["S", "E", "N", "W"] as const)
    for (const action of ["walk", "idle", "cast"] as const)
      invariant(moves[`${dir}-${action}`]?.playback === (action === "cast" ? "once" : "loop"), "missing_motion");
  const spell = await motion(effect),
    interaction = await motion(selected);
  invariant(spell.playback === "once", "effect_not_once");
  const snapshot: Omit<SceneSnapshot, "digest"> = {
    version: "playback/1",
    projectId: p,
    setId: id,
    manifest: m.packageDigest,
    candidate,
    versions,
    units: { time: "ms", space: "px", origin: "top-left" },
    layout: topology(map),
    board: {
      ...board,
      columns: cols,
      rows,
      tile,
      entry: center(entry.cell),
      goal: center(goal.cell),
      blocked,
      road: map.generatedLayers.roadMasks,
      planes: [
        [w, 0, w, h],
        [2 * w, 0, w, h],
      ],
      shore: m.ground.layout.waterSide,
    },
    objects,
    props: props.map((o) => ({ id: o.e.id, name: o.e.name })),
    interaction: {
      ...interaction,
      at: [door.offset[0] + door.size[0] - Math.floor(tile / 2), door.offset[1] + tile],
      radius: tile * 1.75,
      divisor: Math.max(1, Math.ceil(interaction.frames[0]!.rect[3] / (tile * 2))),
    },
    spell,
    moves,
    events: { cast: 0, interact: "nearby" },
    integrity: { checked, missing: 0 },
  };
  const { versions: _, candidate: __, ...content } = snapshot;
  return { ...snapshot, digest: canonicalDigest(content) };
}

import type { z } from "zod";
import { target, type ScenePrepare, type Prepared, type Commit } from "@/contracts/godot-scene";
import { canonicalDigest } from "@/domain/canonical-json";
import { getAsset, getRevision } from "../../../catalog/assets";
import { isVoxelRevision } from "../../../catalog/library";
import { DomainFailure } from "../../../errors";
import type { WorkerDeps } from "../../../jobs/context";
import { sceneSnapshot } from "../../../project-workspace/scene/snapshot";
import { inventory, invariant } from "../../../project-workspace/sets/graph";
import { head, manifest, row } from "../../../project-workspace/sets/store";
import { read } from "../../../project-workspace/sets/world";
import { EXPORT_PROFILES } from "../../profiles";
import { runtimeHash } from "./project";

const converter = "pixelforge.scene/1.0.0";
export function checkKind(family: string, kind: string, revisionId: string) {
  const kinds: Record<string, readonly string[] | undefined> = EXPORT_PROFILES[target].kinds;
  if (!Object.hasOwn(kinds, family) || !kinds[family]?.includes(kind))
    throw new DomainFailure("coverage_incomplete", "Unsupported scene asset.", {
      revisionId,
      reason: "unsupported_scene_kind",
    });
}
export async function prepareScene(ctx: WorkerDeps, p: string, query: z.infer<typeof ScenePrepare>, executing = false) {
  if (!executing && process.env.PIXELFORGE_GODOT_SCENE !== "1")
    throw new DomainFailure("capability_missing", "Godot scene export is disabled.");
  const setId = query.setId ?? head(ctx.db, p).id;
  if (!setId) throw new DomainFailure("not_found", "No active scene.");
  const m = manifest(row(ctx.db, p, setId));
  const ids = m.entries.map((e) => e.id).sort();
  const bytes = m.entries.reduce((sum, e) => sum + e.files.reduce((n, f) => n + f.bytes, 0), 0);
  invariant(ids.length <= 500 && bytes <= 128 * 1024 * 1024, "scene_too_large");
  const inputs = [];
  for (const e of m.entries) {
    const rev = getRevision(ctx.db, p, e.id),
      asset = getAsset(ctx.db, p, rev.assetId);
    if (isVoxelRevision(rev)) throw new DomainFailure("coverage_incomplete", "Download the voxel ZIP separately for 3D models.",
      { reason: "voxel_target_unsupported", revisionId: e.id });
    checkKind(asset.family, asset.kind, e.id);
    if (asset.archivedAt || rev.status !== "approved")
      throw new DomainFailure("coverage_incomplete", "Revision is not approved.", { revisionId: e.id, reason: "not_approved" });
    for (const f of e.files) {
      if (!["image/png", "application/json"].includes(f.mime))
        throw new DomainFailure("coverage_incomplete", "Unsupported file.", { revisionId: e.id, reason: "unsupported_scene_file" });
      try {
        await read(ctx, rev, f.fileKey);
      } catch {
        throw new DomainFailure("coverage_incomplete", "Scene file unavailable.", {
          revisionId: e.id,
          reason: "invalid_scene_file",
        });
      }
      inputs.push([e.id, asset.family, asset.kind, f.fileKey, f.sha256, f.bytes]);
    }
  }
  const scene = await sceneSnapshot(ctx, p, { ...query, setId });
  const primary = [scene.interaction, scene.spell, ...scene.objects, scene.board, ...Object.values(scene.moves)];
  const dependencies = ids.filter((id) => !primary.some((src) => src.revisionId === id));
  const plan = {
    profile: target,
    setId: scene.setId,
    interaction: scene.interaction.revisionId,
    converter,
    snapshot: scene.digest,
    revisionIds: ids,
    dependencies,
    files: inputs.length,
    bytes,
    strategy: "single" as const,
  };
  const digest = canonicalDigest({ plan, inputs, runtimeHash, links: m.links, manifest: m.packageDigest });
  const prepared: Prepared = {
    ...plan,
    digest,
    versions: scene.versions.filter((v) => !v.candidate).map(({ id, current, number }) => ({ id, current, number })),
  };
  // A changing catalogue cannot win an async preflight with stale links.
  invariant(
    inventory(
      ctx.db,
      p,
      m.entries.map((e) => e.id),
    ).source === m.source,
    "changed_references",
  );
  if (m.entries.some((e) => getRevision(ctx.db, p, e.id).status !== "approved"))
    throw new DomainFailure("revision_conflict", "Scene revisions changed.");
  return { scene, prepared };
}
export async function confirmScene(ctx: WorkerDeps, p: string, input: Commit, executing = false) {
  const pack = await prepareScene(ctx, p, input, executing);
  if (pack.prepared.digest !== input.digest)
    throw new DomainFailure("revision_conflict", "Scene changed. Prepare the project again.");
  return pack;
}

import { parseRevisionPayload } from "@/contracts";
import { entryRefs } from "@/domain/manifest/refs";
import { type LocalizedText, tx } from "@/i18n/locales";
import { getAsset, getProject, getRevision, type AssetView, type RevisionView } from "../catalog/catalog";
import { isVoxelRevision } from "../catalog/library";
import type { Db } from "../db/connection";
import type { Studio } from "../studio";
import { resolveClosure } from "./package";
import { EXPORT_PROFILES } from "./profiles";
import { godotTarget } from "./targets/godot";
import { invalidFiles } from "./verify-inventory";

// Only explicit selections become native resources. Runtime dependencies travel with the package.
export function godotEntry(asset: AssetView, revision: RevisionView, selected: boolean) {
  const problem = (code: string, reason: LocalizedText) => ({
    code, message: tx(`${asset.name} r${revision.number}: ${reason["pt-BR"]}`, `${asset.name} r${revision.number}: ${reason.en}`),
  });
  if (selected && !EXPORT_PROFILES["godot-v1"].kinds[asset.family]?.includes(asset.kind))
    return problem("unsupported_asset", tx("tipo não suportado pelo formato", "asset type not supported by the format"));
  const parsed = parseRevisionPayload(asset.family, asset.kind, revision.payload);
  if (!parsed.success) return problem("invalid_revision", tx("revisão inválida", "invalid revision"));
  if (selected) {
    const reason = godotTarget.problem({ ...parsed.entry, revisionId: revision.id, assetId: asset.id, name: asset.name });
    if (reason) return problem("unsupported_asset", reason);
  }
  return { entry: parsed.entry };
}

// Run again in the short enqueue transaction. Never hold the database lock while hashing files.
export function currentGodotSelection(db: Db, projectId: string, ids: string[]) {
  const selected = [...new Set(ids)];
  const count = db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM asset_revisions r JOIN assets a ON r.asset_id = a.id AND r.project_id = a.project_id
     WHERE r.project_id = :project AND r.id IN (SELECT value FROM json_each(:ids))
       AND r.status = 'approved' AND a.archived_at IS NULL AND a.approved_revision_id = r.id`,
    { project: projectId, ids: JSON.stringify(selected) });
  return count?.n === selected.length;
}

export async function previewGodot(studio: Studio, projectId: string, ids: string[]) {
  const { db, blobs } = studio;
  getProject(db, projectId);
  const selected = new Set(ids);
  const revisionIds = [...selected].sort();
  const closure = resolveClosure(db, projectId, revisionIds);
  const problems: { revisionId: string; code: string }[] = closure.problems.map(({ code, revisionId }) => ({ code, revisionId }));
  const rejected = new Set(problems.map(p => p.revisionId));
  const files = new Map<string, { bytes: number; revisions: Set<string> }>();
  for (const revisionId of closure.revisionIds) {
    if (rejected.has(revisionId)) continue;
    const revision = getRevision(db, projectId, revisionId);
    const asset = getAsset(db, projectId, revision.assetId);
    const direct = selected.has(revisionId);
    if (asset.archivedAt || (direct && asset.approvedRevisionId !== revisionId)) {
      problems.push({ revisionId, code: "not_approved" });
      continue;
    }
    if (isVoxelRevision(revision)) {
      problems.push({ revisionId, code: "voxel_target_unsupported" });
      continue;
    }
    const result = godotEntry(asset, revision, direct);
    if ("code" in result) {
      problems.push({ revisionId, code: result.code });
      continue;
    }
    // Match buildPortablePackage: only referenced files, deduplicated by content.
    const refs = new Set(entryRefs(result.entry).files.map(ref => ref.fileId));
    const linked = new Map(revision.files.map(file => [file.fileKey, file]));
    for (const key of refs) {
      const file = linked.get(key);
      if (!file) {
        problems.push({ revisionId, code: "invalid_file" });
        break;
      }
      const item = files.get(file.sha256) ?? { bytes: file.bytes, revisions: new Set<string>() };
      item.revisions.add(revisionId);
      files.set(file.sha256, item);
    }
  }
  const invalid = await invalidFiles(blobs, files);
  for (const revisionId of invalid) problems.push({ revisionId, code: "invalid_file" });
  const bytes = [...files.values()].reduce((sum, item) => sum + item.bytes, 0);
  return { revisionIds, dependencies: closure.added, files: files.size, bytes, problems };
}

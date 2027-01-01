import { Id } from "@/contracts";
import { type AssetPreview, EffectStage } from "@/contracts/asset-plan";
import { LibrarySearch } from "@/contracts/library";
import type { LibraryCoverFrame, LibraryDetailView, LibraryEffectSequence, LibraryPageView } from "@/contracts/library-view";
import { z } from "zod";
import type { Db } from "../db/connection";
import { DomainFailure } from "../errors";
import type { Studio } from "../studio";
import { assetLineage, getAsset, getRevision, listRevisions, type RevisionView } from "./assets";
import { VOXEL_FILES, VOXEL_MODEL_FORMATS } from "@/contracts/voxel";
import { latestLibraryCandidate, libraryMembership } from "./library-membership";
import { getProject } from "./projects";

const coverRect = z.tuple([z.int().nonnegative(), z.int().nonnegative(), z.int().positive(), z.int().positive()]);
const effectSequencePayload = z.object({
  stages: z.array(z.object({ stage: EffectStage, frameCount: z.int().positive(), sourceRevisionId: Id })).min(2),
});
const effectSequenceReport = z.object({
  spec: z.object({ name: z.string().trim().min(1), variant: z.object({ effectStage: z.literal("sequence") }) }),
});

function frameCrop(crop: string | null, width: number | null, height: number | null): LibraryCoverFrame | undefined {
  if (!crop || !width || !height || !Number.isInteger(width) || !Number.isInteger(height)) return;
  const rect = coverRect.safeParse(JSON.parse(crop));
  if (!rect.success) return;
  const [x, y, w, h] = rect.data;
  if (x + w <= width && y + h <= height) return { width, height, rect: rect.data };
}

export function searchLibrary(db: Db, projectId: string | null, filter: z.infer<typeof LibrarySearch>,
    existingOnly = false, groupSkills = false): LibraryPageView {
  if (projectId) getProject(db, projectId);
  if (filter.deliverySet && (!projectId || !db.get(
    "SELECT 1 FROM revision_set_heads WHERE project_id=:project AND active_id=:active",
    {project:projectId,active:filter.deliverySet}))) {
    throw new DomainFailure("revision_conflict","Refresh the active set before browsing its assets.");
  }
  // Count and paginate the same narrow set of keys. Only fetch covers for the visible page.
  const form = `COALESCE(json_extract(r.technical_report_json, '$.spec.form'), CASE
        WHEN a.kind = 'tilemap' THEN 'layout' WHEN a.family = 'tileset' THEN 'tile'
        WHEN a.kind IN ('clip', 'motion') OR (a.family = 'vfx' AND json_array_length(r.payload_json, '$.frames') > 0) THEN 'clip'
        WHEN a.family <> 'audio' THEN 'still' END)`;
  const motion = `CASE WHEN form = 'clip' THEN 'animated'
      WHEN form IN ('still', 'tile', 'layout') THEN 'static' END`;
  // A release always uses its pinned approvals, even if newer drafts exist.
  const revision = filter.status === "candidate" && !filter.deliverySet ? latestLibraryCandidate : "a.library_revision_id";
  const view = `WITH ${libraryMembership}, items AS (
    SELECT a.id, a.updated_at AS updatedAt, r.id AS revisionId,
      COALESCE(r.status, 'empty') AS status, ${form} AS form
    FROM library_members a
    LEFT JOIN asset_revisions r ON r.id = ${revision}
    WHERE (:family IS NULL OR a.family = :family)
      ${filter.deliverySet ? `AND a.library_revision_id IN (
        SELECT json_extract(e.value,'$.id') FROM revision_sets s,json_each(s.manifest_json,'$.entries') e
        WHERE s.project_id=:project AND s.id=:deliverySet AND e.key<json_extract(s.manifest_json,'$.visible'))` : ""}
      AND (:q = '' OR instr(lower(a.name), lower(:q)) > 0 OR a.id = :q OR EXISTS (
        SELECT 1 FROM skill_stages s JOIN assets member ON member.id = s.stageId
        WHERE s.skillId = a.id AND (member.id = :q OR instr(lower(member.name), lower(:q)) > 0)))
      AND (:tag IS NULL OR EXISTS (SELECT 1 FROM asset_tags t WHERE t.project_id = a.project_id AND t.tag = :tag
        AND (t.asset_id = a.id OR EXISTS (SELECT 1 FROM skill_stages s WHERE s.skillId = a.id AND s.stageId = t.asset_id))))
  ), matching AS MATERIALIZED (
    SELECT id, updatedAt, revisionId FROM items
    WHERE (:status IS NULL OR status = :status) AND (:form IS NULL OR form = :form)
      AND (:motion IS NULL OR :motion = ${motion})
  ), totals AS (SELECT COUNT(*) AS total FROM matching),
  windowed AS MATERIALIZED (
    SELECT * FROM matching ORDER BY updatedAt DESC, id LIMIT :limit
    OFFSET CASE WHEN :existingOnly THEN MIN(:offset,
      (SELECT CAST(MAX(total - 1, 0) / :limit AS INTEGER) * :limit FROM totals)) ELSE :offset END
  ), cards AS MATERIALIZED (
    SELECT a.id, CASE WHEN EXISTS (SELECT 1 FROM skill_stages s WHERE s.skillId = a.id)
      THEN COALESCE(NULLIF(json_extract(r.technical_report_json, '$.spec.name'), ''), a.name)
      ELSE a.name END AS name, a.family, a.kind, a.created_at AS createdAt, a.updated_at AS updatedAt,
      a.project_id AS projectId, p.name AS projectName, r.id AS revisionId,
      COALESCE(r.status, 'empty') AS status,
      ${form} AS form,
      (SELECT f.id FROM revision_files f JOIN blobs b ON b.sha256 = f.blob_sha256
       WHERE f.revision_id = r.id AND b.mime = 'image/png'
       ORDER BY CASE f.role WHEN 'normalized' THEN 0 WHEN 'preview' THEN 1 ELSE 2 END, f.idx, f.id LIMIT 1) AS coverFileId
    FROM windowed w JOIN assets a ON a.id = w.id JOIN projects p ON p.id = a.project_id
    LEFT JOIN asset_revisions r ON r.id = w.revisionId
  ), results AS (SELECT *, ${motion} AS motion FROM cards)`;
  const params = { project: projectId, ...(filter.deliverySet && {deliverySet:filter.deliverySet}), family: filter.family ?? null, q: filter.q, tag: filter.tag ?? null,
    status: filter.status ?? null, form: filter.form ?? null, motion: filter.motion ?? null,
    existingOnly: Number(existingOnly), groupSkills: Number(groupSkills) };
  return db.transaction(() => {
    const rows = db.all<LibraryPageView["assets"][number] & {
      total: number; crop: string | null; coverWidth: number | null; coverHeight: number | null; animationFileId: string | null;
    }>(
      `${view}
       SELECT totals.total, results.*, json_extract(b.metadata_json, '$.width') AS coverWidth, json_extract(b.metadata_json, '$.height') AS coverHeight,
         CASE WHEN results.form = 'clip' THEN (
           SELECT m.id FROM revision_files m JOIN blobs metadata ON metadata.sha256 = m.blob_sha256
           WHERE m.revision_id = results.revisionId AND m.role = 'metadata' AND metadata.mime = 'application/json'
           ORDER BY m.idx LIMIT 1
         ) END AS animationFileId,
         CASE
           WHEN json_extract(r.technical_report_json, '$.workspaceEdit.strategy') = 'pixel-animation'
             THEN json_extract(r.technical_report_json, '$.workspaceEdit.output.preview.frames[0].rect')
           WHEN results.form = 'clip' AND json_extract(r.payload_json, '$.frames[0].fileId') = f.file_key
             AND json_type(r.payload_json, '$.frames[0].rect') = 'array'
             THEN json_extract(r.payload_json, '$.frames[0].rect')
           WHEN results.form = 'clip' AND json_array_length(r.payload_json, '$.frames[0].layers') = 1
             AND json_extract(r.payload_json, '$.frames[0].layers[0].fileId') = f.file_key
             AND json_type(r.payload_json, '$.frames[0].layers[0].rect') = 'array'
             THEN json_extract(r.payload_json, '$.frames[0].layers[0].rect')
         END AS crop
       FROM totals LEFT JOIN results ON TRUE
       LEFT JOIN asset_revisions r ON r.id = results.revisionId
       LEFT JOIN revision_files f ON f.id = results.coverFileId
       LEFT JOIN blobs b ON b.sha256 = f.blob_sha256
       ORDER BY results.updatedAt DESC, results.id`,
      { ...params, limit: filter.limit, offset: (filter.page - 1) * filter.limit });
    // A left join retains the count even for an empty page.
    const total = rows[0]!.total;
    const page = existingOnly ? Math.min(filter.page, Math.max(1, Math.ceil(total / filter.limit))) : filter.page;
    const assets = rows[0]!.id === null ? [] : rows;
    return { assets: assets.map(({ total: _total, crop, coverWidth, coverHeight, animationFileId, ...item }) => {
      const coverFrame = frameCrop(crop, coverWidth, coverHeight);
      return { ...item, ...(coverFrame && { coverFrame }),
        ...(item.coverFileId && animationFileId && { coverAnimationFileId: animationFileId }) };
    }), total, page, limit: filter.limit };
  }, "deferred");
}

export function libraryAsset(studio: Studio, projectId: string, assetId: string): LibraryDetailView {
  return studio.db.transaction(() => {
    const asset = getAsset(studio.db, projectId, assetId);
    const revisions = listRevisions(studio.db, projectId, assetId);
    const lineage = assetLineage(studio.db, projectId, assetId);
    const effectSequences: Record<string, LibraryEffectSequence> = {};
    if (asset.family === "vfx") {
      for (const revision of revisions) {
        const report=revision.technicalReport as {spec?:{name?:string};workspaceEdit?:{strategy?:string;output?:{preview?:AssetPreview}}}|null;
        const edit=report?.workspaceEdit;
        const ranges=edit?.output?.preview?.stages;
        if(edit?.strategy==="pixel-animation"&&ranges?.length){
          effectSequences[revision.id]={name:report?.spec?.name??asset.name,
            stages:ranges.map(({stage,label,frameCount})=>({stage,label,frameCount,assetId,revisionId:revision.id}))};
          continue;
        }
        const source = effectSequenceReport.safeParse(revision.technicalReport);
        const payload = effectSequencePayload.safeParse(revision.payload);
        if (!source.success || !payload.success) continue;
        const links = new Map((lineage[revision.id] ?? []).filter(ref => ref.role === "stage-source").map(ref => [ref.revisionId, ref.assetId]));
        const stages = payload.data.stages.flatMap(({ stage, frameCount, sourceRevisionId }) => {
          const assetId = links.get(sourceRevisionId);
          return assetId ? [{ stage, frameCount, assetId, revisionId: sourceRevisionId }] : [];
        });
        if (stages.length) effectSequences[revision.id] = { name: source.data.spec.name, stages };
      }
    }
    const tags = studio.db.all<{ tag: string }>(
      "SELECT tag FROM asset_tags WHERE project_id = :project AND asset_id = :asset ORDER BY tag",
      { project: projectId, asset: assetId },
    ).map(item => item.tag);
    return { asset, revisions: revisions.map(displayRevision), lineage, tags, ...(Object.keys(effectSequences).length ? { effectSequences } : {}) };
  }, "deferred");
}

export const RevisionTag = z.string().trim().min(1).max(48);

export function hasBlockedMaterialLicense(value: unknown) {
  const report = value as { license?: { status?: string }; qa?: { license?: { status?: string } } } | null;
  const license = report?.license ?? report?.qa?.license;
  return license?.status === "missing" || license?.status === "blocked";
}

export function setAssetTag(studio: Studio, projectId: string, assetId: string, tag: string, enabled: boolean) {
  return studio.db.transaction(() => {
    getAsset(studio.db, projectId, assetId);
    const params = { project: projectId, asset: assetId, tag };
    if (enabled) {
      studio.db.run(`INSERT INTO asset_tags (project_id, asset_id, tag, created_at)
        VALUES (:project, :asset, :tag, :now) ON CONFLICT(asset_id, tag) DO NOTHING`,
      { ...params, now: studio.clock.now().toISOString() });
    } else {
      studio.db.run("DELETE FROM asset_tags WHERE project_id = :project AND asset_id = :asset AND tag = :tag", params);
    }
    return { tag, enabled };
  });
}

export function isVoxelRevision(revision: RevisionView) {
  return (revision.technicalReport as { spec?: { production?: string } } | null)?.spec?.production === "voxel-static" ||
    revision.files.some(file => VOXEL_MODEL_FORMATS.some(kind => file.fileKey === VOXEL_FILES[kind].key));
}

/** The recipe is a separate gated file, not public library metadata. */
export function displayRevision(revision: RevisionView) {
  if (!isVoxelRevision(revision)) return revision;
  const { recipe: _recipe, ...technicalReport } = (revision.technicalReport ?? {}) as Record<string, unknown>;
  return { ...revision, technicalReport };
}

export function assertDeliverableFile(db: Db, projectId: string, fileId: string, candidateId?: string) {
  const row = db.get<{ revision_id: string; status: string }>(`SELECT r.id AS revision_id, r.status
    FROM revision_files f JOIN asset_revisions r ON r.id = f.revision_id AND r.project_id = f.project_id
    WHERE f.id = :file AND f.project_id = :project`, { file: fileId, project: projectId });
  if(candidateId && (!row||candidateId!==row.revision_id))throw new DomainFailure("not_found","Candidate file not found.");
  if (!row) return;
  const verifiedCandidate=candidateId&&row.status==="candidate"&&
    (getRevision(db,projectId,row.revision_id).technicalReport as {workspaceEdit?:{machinePassed?:boolean}}|null)?.workspaceEdit?.machinePassed;
  if (!verifiedCandidate && row.status !== "approved") throw new DomainFailure("validation_failed", "Only approved revisions may be delivered");
  const revision = getRevision(db, projectId, Id.parse(row.revision_id));
  if (isVoxelRevision(revision)) {
    if (getAsset(db, projectId, revision.assetId).archivedAt) throw new DomainFailure("not_found", "Asset unavailable.");
    if (candidateId || row.status !== "approved") throw new DomainFailure("validation_failed", "Only approved voxel files may be delivered.");
  }
  if ((revision.technicalReport as {referenceOnly?:boolean}|null)?.referenceOnly)throw new DomainFailure("validation_failed","Style references cannot be delivered.");
  if (hasBlockedMaterialLicense(revision.technicalReport)) {
    throw new DomainFailure("validation_failed", "The revision requires a cleared material license", { revisionId: revision.id });
  }
  return revision;
}

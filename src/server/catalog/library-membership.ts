import type { Db } from "../db/connection";

export const visibleLibrary = { existingOnly: 1, groupSkills: 1 } as const;

const visibleRevision = `COALESCE(json_extract(r.technical_report_json,'$.bindingOnly'),0)=0`;
const standaloneRevision = `json_extract(r.technical_report_json,'$.revisionSet') IS NULL AND
      json_extract(r.technical_report_json,'$.referencePlan') IS NULL`;

// Only ordinary candidates can be reviewed from a library card. Keep one card per asset.
export const latestLibraryCandidate = `(
  SELECT r.id FROM asset_revisions r
  WHERE r.asset_id = a.id AND r.project_id = a.project_id AND r.status = 'candidate'
    AND ${visibleRevision} AND ${standaloneRevision}
  ORDER BY r.number DESC LIMIT 1
)`;

// Unfiltered card membership is shared by library search and project counters.
// Build the stage membership once per statement so each asset can do an indexed lookup.
export const libraryMembership = `skill_stages AS MATERIALIZED (
  SELECT owner.id AS skillId, stage.asset_id AS stageId
  FROM assets owner
  JOIN asset_revisions sequence ON sequence.id = owner.approved_revision_id AND sequence.project_id = owner.project_id
  JOIN revision_edges edge ON edge.from_revision_id = sequence.id AND edge.project_id = owner.project_id AND edge.role = 'stage-source'
  JOIN asset_revisions stage ON stage.id = edge.to_revision_id AND stage.project_id = owner.project_id
  WHERE :groupSkills = 1 AND (:project IS NULL OR owner.project_id = :project)
    AND owner.family = 'vfx' AND owner.archived_at IS NULL AND sequence.status = 'approved'
    AND json_extract(sequence.technical_report_json, '$.spec.variant.effectStage') = 'sequence'
), library_members AS (
  SELECT a.*, r.id AS library_revision_id
  FROM assets a
  LEFT JOIN asset_revisions r ON r.project_id = a.project_id AND r.id = COALESCE(a.approved_revision_id,
    (SELECT rr.id FROM asset_revisions rr WHERE rr.asset_id = a.id ORDER BY rr.number DESC LIMIT 1))
  WHERE (:project IS NULL OR a.project_id = :project) AND a.archived_at IS NULL
    AND ${visibleRevision}
    AND (a.approved_revision_id IS NOT NULL OR (${standaloneRevision}))
    AND (:existingOnly = 0 OR r.id IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM skill_stages s WHERE s.stageId = a.id)
)`;

export function countLibraryAssets(db: Db, projectId: string): number {
  return db.get<{ count: number }>(`WITH ${libraryMembership} SELECT COUNT(*) count FROM library_members`,
    { project: projectId, ...visibleLibrary })!.count;
}

import { lockedChanges } from "@/domain/production/style-locks";
import { canonicalDigest } from "@/domain/canonical-json";
import { StylePayload } from "@/contracts/style";
import { getProject, getRevision, getStyleRevision } from "../catalog/catalog";
import type { Db } from "../db/connection";
import { DomainFailure } from "../errors";
import { lookupAssetPlan } from "../generation/planning/asset-harness";

export function styleVersions(db: Db, projectId: string, before?: number) {
  getProject(db, projectId);
  const items = db.all<{ id: string; number: number; createdAt: string; digest: string }>(`SELECT id, number, created_at AS createdAt,
    payload_digest AS digest FROM style_revisions WHERE project_id = :p AND (:before IS NULL OR number < :before) ORDER BY number DESC LIMIT 21`,
  { p: projectId, before: before ?? null });
  const versions = items.slice(0, 20);
  return { versions, next: items.length > versions.length ? versions.at(-1)!.number : null };
}

export function validateStyleReferences(db: Db, projectId: string, payload: StylePayload) {
  for (const id of new Set([...payload.references.map(item => item.revisionId), ...payload.approvedExampleRevisionIds])) {
    const revision=getRevision(db,projectId,id);
    const cycle=db.get(`WITH RECURSIVE edges(a,b) AS (
      SELECT :id,:id UNION SELECT edges.b,e.to_revision_id FROM edges JOIN revision_edges e
      ON edges.b=e.from_revision_id WHERE e.project_id=:p
    ), paths(a,b) AS (
      SELECT e.from_revision_id,e.to_revision_id FROM revision_edges e JOIN edges ON e.from_revision_id=edges.b WHERE e.project_id=:p
      UNION SELECT paths.a,e.to_revision_id FROM paths JOIN revision_edges e ON paths.b=e.from_revision_id WHERE e.project_id=:p
    ) SELECT 1 FROM paths WHERE a=b LIMIT 1`,{p:projectId,id});
    if(cycle)throw new DomainFailure("validation_failed","Circular reference dependency.");
    const proof=payload.references.find(r=>r.revisionId===id)?.proof;
    if(proof&&!revision.files.some(f=>f.sha256===proof.sha256&&f.mime==="image/png"&&f.role==="normalized"))
      throw new DomainFailure("validation_failed","Reference proof does not match the approved PNG.");
    if(revision.status !== "approved") throw new DomainFailure("validation_failed", "Style references must identify approved project revisions.");
  }
}

export function styleImpact(db: Db, projectId: string, input: { from: string; to?: string; draft?: StylePayload; planId?: string }) {
  const before = getStyleRevision(db, projectId, input.from);
  const after = input.draft ?? (input.to ? getStyleRevision(db, projectId, input.to).payload : before.payload);
  if (input.draft) validateStyleReferences(db, projectId, after);
  const keys = new Set([...Object.keys(before.payload),...Object.keys(after)] as (keyof StylePayload)[]);
  const changes = [...keys].filter(key => canonicalDigest(before.payload[key]??null) !== canonicalDigest(after[key]??null))
    .map(key => ({ key, before: before.payload[key], after: after[key] }));
  const plan = input.planId ? lookupAssetPlan(db, projectId, input.planId).plan : null;
  const linked = db.all<{ revisionId: string; assetId: string; name: string; styleRevisionId: string | null; direct: number; throughRevision: string | null }>(`
    WITH RECURSIVE affected(id, through, depth) AS (
      SELECT id, NULL, 0 FROM asset_revisions WHERE project_id = :p AND style_revision_id = :from
      UNION SELECT e.from_revision_id, a.id, a.depth+1 FROM revision_edges e JOIN affected a ON a.id = e.to_revision_id
      WHERE e.project_id = :p AND a.depth < 12
    ) SELECT DISTINCT r.id AS revisionId, a.id AS assetId, a.name, r.style_revision_id AS styleRevisionId,
      (affected.depth = 0) AS direct, affected.through AS throughRevision
    FROM affected JOIN asset_revisions r ON r.id = affected.id AND r.project_id = :p
    JOIN assets a ON a.approved_revision_id = r.id AND a.archived_at IS NULL ORDER BY direct DESC, a.name LIMIT 200`,
  { p: projectId, from: before.id });
  return { changes, lockedFields: lockedChanges(before.payload, after), assets: changes.length ? linked : [],
    plans: changes.length ? db.all<{ id: string; createdAt: string }>("SELECT id, created_at AS createdAt FROM asset_plans WHERE project_id = :p AND style_revision_id = :from ORDER BY created_at DESC LIMIT 50",
      { p: projectId, from: before.id }) : [],
    planStyleRevisionId: plan?.styleRevisionId ?? null,
    dependencies: plan?.slots.map(slot => ({ id: slot.id, name: slot.spec.name, label: slot.spec.variant.label, profile: slot.spec.profile,
      unit: slot.spec.unit ?? slot.spec.key, dependsOn: slot.dependencies })) ?? [],
    references: styleReferences(db, projectId, after) };
}

export function styleReferences(db: Db, projectId: string, payload: StylePayload) {
  return payload.references.map(ref => {
    const file = db.get<{ id: string }>(`SELECT f.id FROM revision_files f JOIN blobs b ON b.sha256 = f.blob_sha256
      WHERE f.project_id = :p AND f.revision_id = :r AND b.mime = 'image/png'
      ORDER BY (f.role = 'normalized') DESC, f.idx LIMIT 1`, { p: projectId, r: ref.revisionId });
    return { ...ref, fileId: file?.id ?? null };
  });
}

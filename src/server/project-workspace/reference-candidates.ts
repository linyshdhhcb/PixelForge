import { existsSync } from "node:fs";
import type { ReferencePreview } from "@/contracts/reference-derivation";
import { canonicalDigest } from "@/domain/canonical-json";
import { getAsset, getRevision, reviewRevision, type PublishFile, type RevisionView } from "../catalog/catalog";
import { hasBlockedMaterialLicense } from "../catalog/library";
import { DomainFailure } from "../errors";
import type { Studio } from "../studio";
import { sourceFor } from "./workspace-revisions";

export function conflict(): never {
  throw new DomainFailure("revision_conflict", "The source or candidate changed. Check the selected revision again.");
}

export function referenceSource(p: ReferencePreview) {
  const { projectId, assetId, revisionId, fileId, sha256, number, styleRevisionId } = p;
  return { projectId, assetId, revisionId, fileId, sha256, number, styleRevisionId };
}

function current(studio: Studio, p: ReferencePreview) {
  const source = sourceFor(studio.db, p.projectId, p.assetId, p.revisionId);
  if (source.status !== "approved" || source.styleRevisionId !== p.styleRevisionId ||
      !source.files.some(f => f.id === p.fileId && f.sha256 === p.sha256)) conflict();
}

// Start at the indexed revision edge. The key is scoped to this exact source and never a model credential.
export function referenceChildren(studio: Studio, p: ReferencePreview, role: string, key?: string) {
  return studio.db.all<{ id: string }>(`SELECT r.id FROM revision_edges e
    JOIN asset_revisions r ON r.project_id=e.project_id AND r.id=e.from_revision_id
    JOIN assets a ON a.id=r.asset_id AND a.project_id=r.project_id
    WHERE e.project_id=:project AND e.to_revision_id=:source AND e.role=:role AND e.runtime=0 AND r.origin='local_process'
      AND ((:key IS NOT NULL AND json_extract(r.technical_report_json,'$.referencePlan.key')=:key)
        OR (:key IS NULL AND a.archived_at IS NULL AND
          (r.status='candidate' OR (r.status='approved' AND a.approved_revision_id=r.id))))
    ORDER BY r.rowid DESC LIMIT 24`,
    { project: p.projectId, source: p.revisionId, role, key: key ?? null })
    .map(row => getRevision(studio.db, p.projectId, row.id));
}

export function previousConfirmation(studio: Studio, p: ReferencePreview, role: string, key: string, digest: string) {
  const [prior] = referenceChildren(studio, p, role, key);
  if (prior) {
    if ((prior.technicalReport as {referencePlan?: {digest?: string}})?.referencePlan?.digest !== digest)
      throw new DomainFailure("idempotency_conflict", "This confirmation belongs to another choice.");
    if (getAsset(studio.db, p.projectId, prior.assetId).archivedAt) conflict();
  }
  return prior;
}

export async function decideReference(studio: Studio, p: ReferencePreview, role: string,
  id: string, action: "adopt" | "discard", validate: (revision: RevisionView) => void) {
  const { db, clock } = studio;
  const read = () => {
    const edge = db.get(`SELECT 1 FROM revision_edges WHERE project_id=:project AND from_revision_id=:id
      AND to_revision_id=:source AND role=:role AND runtime=0`, { project: p.projectId, id, source: p.revisionId, role });
    if (!edge) conflict();
    const revision = getRevision(db, p.projectId, id);
    if (getAsset(db, p.projectId, revision.assetId).archivedAt || hasBlockedMaterialLicense(revision.technicalReport)) conflict();
    validate(revision);
    return revision;
  };
  const before = read();
  if (action === "adopt") {
    for (const file of before.files) {
      if (!await studio.blobs.verify(file.sha256)) conflict();
    }
  }
  return db.transaction(() => {
    current(studio, p);
    const revision = read();
    if (canonicalDigest(before.files) !== canonicalDigest(revision.files)) conflict();
    if (revision.status === (action === "adopt" ? "approved" : "rejected")) return revision;
    if (revision.status !== "candidate") conflict();
    return reviewRevision(db, clock, { projectId: p.projectId, assetId: revision.assetId, revisionId: id,
      decision: action === "adopt" ? "approve" : "reject", expectedActiveRevisionId: null,
      reason: "reference-" + action }, "reference").revision;
  });
}

// No network or queue. Check the source again under the publication lock after raster work.
export async function publishReferenceFiles(studio: Studio, p: ReferencePreview,
  files: Array<Omit<PublishFile, "blob"> & {
    blob: Omit<PublishFile["blob"], "sha256" | "bytes">; data: Uint8Array;
  }>, publish: (written: PublishFile[]) => RevisionView) {
  const written: PublishFile[] = [];
  try {
    for (const { data, blob, ...file } of files) {
      const { sha256, bytes } = await studio.blobs.putBytes(data);
      written.push({ ...file, blob: { ...blob, sha256, bytes } });
    }
    if (!await studio.blobs.verify(p.sha256)) conflict();
    return studio.db.transaction(() => {
      current(studio, p);
      if (!written.every(f => existsSync(studio.blobs.pathFor(f.blob.sha256)))) conflict();
      return publish(written);
    });
  } catch (error) {
    for (const { blob } of written) studio.db.run(
      "INSERT OR IGNORE INTO project_file_cleanup SELECT 'blob',:key WHERE NOT EXISTS (SELECT 1 FROM blobs WHERE sha256=:key)",
      { key: blob.sha256 });
    throw error;
  }
}

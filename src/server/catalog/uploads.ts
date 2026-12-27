import { type LocalizedText, tx } from "@/i18n/locales";
import type { FileModality } from "@/contracts";
import type { Db } from "../db/connection";
import { DomainFailure } from "../errors";
import { type Clock, iso, newId, parseJson } from "../util";
import { getProject } from "./projects";
import { getBlob, recordBlob, type BlobRecord } from "./blobs";

interface UploadRow {
  id: string;
  project_id: string;
  original_name: string;
  blob_sha256: string;
  normalized_sha256: string | null;
  modality: FileModality;
  status: "pending" | "ready" | "rejected";
  metadata_json: string | null;
  error_json: string | null;
  ingest_job_id: string | null;
  expires_at: string | null;
  created_at: string;
}

export interface UploadView {
  id: string;
  projectId: string;
  originalName: string;
  sha256: string;
  normalizedSha256: string | null;
  modality: FileModality;
  status: UploadRow["status"];
  metadata: Record<string, unknown> | null;
  error: unknown;
  ingestJobId: string | null;
  expiresAt: string | null;
  createdAt: string;
}

const uploadView = (r: UploadRow): UploadView => ({
  id: r.id,
  projectId: r.project_id,
  originalName: r.original_name,
  sha256: r.blob_sha256,
  normalizedSha256: r.normalized_sha256,
  modality: r.modality,
  status: r.status,
  metadata: parseJson(r.metadata_json),
  error: parseJson(r.error_json),
  ingestJobId: r.ingest_job_id,
  expiresAt: r.expires_at,
  createdAt: r.created_at,
});

export function insertUpload(
  db: Db,
  clock: Clock,
  input: { projectId: string; originalName: string; blob: BlobRecord; expiresAt: string | null },
): UploadView {
  return db.transaction(() => {
    getProject(db, input.projectId);
    recordBlob(db, clock, input.blob);
    const id = newId("upl");
    db.run(
      `INSERT INTO uploads (id, project_id, original_name, blob_sha256, modality, status, metadata_json, expires_at, created_at)
       VALUES (:id, :p, :name, :sha, :modality, 'pending', :meta, :exp, :now)`,
      {
        id,
        p: input.projectId,
        name: input.originalName,
        sha: input.blob.sha256,
        modality: input.blob.modality,
        meta: JSON.stringify(input.blob.metadata),
        exp: input.expiresAt,
        now: iso(clock.now()),
      },
    );
    return getUpload(db, input.projectId, id);
  });
}

export function getUpload(db: Db, projectId: string, uploadId: string): UploadView {
  const row = db.get<UploadRow>("SELECT * FROM uploads WHERE id = :id AND project_id = :p", { id: uploadId, p: projectId });
  if (!row) throw new DomainFailure("not_found", tx("Upload não encontrado neste projeto", "Upload not found in this project"));
  return uploadView(row);
}

export function listUploads(db: Db, projectId: string): UploadView[] {
  return db.all<UploadRow>("SELECT * FROM uploads WHERE project_id = :p ORDER BY created_at DESC LIMIT 100", { p: projectId }).map(uploadView);
}

export function linkUploadJob(db: Db, uploadId: string, jobId: string): void {
  db.run("UPDATE uploads SET ingest_job_id = :job WHERE id = :id", { job: jobId, id: uploadId });
}

export function markUploadReady(db: Db, clock: Clock, uploadId: string, normalized: BlobRecord | null, metadata: Record<string, unknown>): void {
  if (normalized) recordBlob(db, clock, normalized);
  db.run("UPDATE uploads SET status = 'ready', normalized_sha256 = :n, metadata_json = :m, error_json = NULL WHERE id = :id", {
    n: normalized?.sha256 ?? null,
    m: JSON.stringify(metadata),
    id: uploadId,
  });
}

export function markUploadRejected(db: Db, uploadId: string, error: { code: string; message: string; messages?: LocalizedText }): void {
  db.run("UPDATE uploads SET status = 'rejected', error_json = :e WHERE id = :id", { e: JSON.stringify(error), id: uploadId });
}

/** Arquivo servível por `GET /media/{fileId}`: vínculo de revisão ou upload do projeto. */
export function resolveMedia(db: Db, projectId: string, fileId: string, variant: "default" | "original"): {
  sha256: string; mime: string; bytes: number; sourceExtension?: "obone" | "aseprite" | null; voxelRevisionId?: string | null;
} {
  const file = db.get<{ sha256: string; mime: string; bytes: number; sourceExtension: "obone" | "aseprite" | null; voxelRevisionId: string | null }>(
    `SELECT f.blob_sha256 AS sha256, b.mime, b.bytes,
      CASE WHEN json_extract(r.technical_report_json, '$.spec.production') = 'voxel-static'
        OR EXISTS (SELECT 1 FROM revision_files v WHERE v.revision_id=r.id AND v.project_id=r.project_id
          AND v.file_key IN ('glb-model','vox-source','voxel-recipe'))
        THEN r.id END AS voxelRevisionId,
      CASE WHEN f.file_key = 'aseprite-source' AND f.role = 'editable-source' AND b.mime = 'application/octet-stream' THEN 'aseprite'
      WHEN f.file_key = 'metadata' AND json_extract(r.technical_report_json, '$.qa.format') = 'openbone' THEN 'obone'
      END AS sourceExtension
     FROM revision_files f JOIN blobs b ON b.sha256 = f.blob_sha256
     JOIN asset_revisions r ON r.id = f.revision_id AND r.project_id = f.project_id
     WHERE f.id = :id AND f.project_id = :p`,
    { id: fileId, p: projectId },
  );
  if (file) return file;
  const upload = db.get<{ blob_sha256: string; normalized_sha256: string | null }>(
    "SELECT blob_sha256, normalized_sha256 FROM uploads WHERE id = :id AND project_id = :p",
    { id: fileId, p: projectId },
  );
  if (upload) {
    const sha = variant === "default" && upload.normalized_sha256 ? upload.normalized_sha256 : upload.blob_sha256;
    const blob = getBlob(db, sha);
    // A model or its source belongs to an approved revision. An upload ID cannot stand in for it.
    if (blob && !["model/gltf-binary", "application/octet-stream", "application/json"].includes(blob.mime))
      return { sha256: sha, mime: blob.mime, bytes: blob.bytes };
  }
  throw new DomainFailure("not_found", tx("Arquivo não encontrado neste projeto", "File not found in this project"));
}


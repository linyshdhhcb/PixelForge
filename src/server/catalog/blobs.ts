import type { FileModality } from "@/contracts";
import type { Db } from "../db/connection";
import { type Clock, iso } from "../util";

export interface BlobRecord {
  sha256: string;
  bytes: number;
  mime: string;
  modality: FileModality;
  metadata: Record<string, unknown>;
}

/**
 * Registra um blob. Metadados são fatos medidos sobre os mesmos bytes: um
 * registro posterior (ex.: dimensões medidas na normalização) é mesclado, não
 * descartado — o mesmo conteúdo pode chegar primeiro como upload e depois
 * como derivado normalizado idêntico.
 */
export function recordBlob(db: Db, clock: Clock, blob: BlobRecord): void {
  db.run(
    `INSERT INTO blobs (sha256, bytes, mime, modality, metadata_json, created_at)
     VALUES (:sha, :bytes, :mime, :modality, :meta, :now)
     ON CONFLICT (sha256) DO UPDATE SET metadata_json = json_patch(blobs.metadata_json, excluded.metadata_json)`,
    { sha: blob.sha256, bytes: blob.bytes, mime: blob.mime, modality: blob.modality, meta: JSON.stringify(blob.metadata), now: iso(clock.now()) },
  );
}

interface BlobRow {
  sha256: string;
  bytes: number;
  mime: string;
  modality: FileModality;
  metadata_json: string;
}

export function getBlob(db: Db, sha256: string): BlobRecord | undefined {
  const row = db.get<BlobRow>("SELECT * FROM blobs WHERE sha256 = :sha", { sha: sha256 });
  return row && { sha256: row.sha256, bytes: row.bytes, mime: row.mime, modality: row.modality, metadata: JSON.parse(row.metadata_json) };
}

// ---------------------------------------------------------------------------
// Projetos e estilo
// ---------------------------------------------------------------------------


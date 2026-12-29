import type { RevisionDependency } from "@/contracts/library-view";
import { tx } from "@/i18n/locales";
import { type AssetFamily, type FileModality, isKnownKind, type ManifestEntry, parseRevisionPayload } from "@/contracts";
import { canonicalDigest } from "@/domain/canonical-json";
import { entryRefs } from "@/domain/manifest/refs";
import type { Db } from "../db/connection";
import { DomainFailure } from "../errors";
import { type Clock, iso, newId, parseJson } from "../util";
import { getProject } from "./projects";
import { observe } from "../observability";
import { getBlob, recordBlob, type BlobRecord } from "./blobs";

interface AssetRow {
  id: string;
  project_id: string;
  family: AssetFamily;
  kind: string;
  name: string;
  approved_revision_id: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AssetView {
  id: string;
  projectId: string;
  family: AssetFamily;
  kind: string;
  name: string;
  approvedRevisionId: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

const assetView = (r: AssetRow): AssetView => ({
  id: r.id,
  projectId: r.project_id,
  family: r.family,
  kind: r.kind,
  name: r.name,
  approvedRevisionId: r.approved_revision_id,
  archivedAt: r.archived_at,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export function createAsset(db: Db, clock: Clock, input: { projectId: string; family: AssetFamily; kind: string; name: string }): AssetView {
  if (!isKnownKind(input.family, input.kind)) {
    throw new DomainFailure("validation_failed", tx(`Tipo ${input.kind} não existe na família ${input.family}`, `Kind ${input.kind} does not exist in family ${input.family}`));
  }
  return db.transaction(() => {
    getProject(db, input.projectId);
    const id = newId("ast");
    const now = iso(clock.now());
    db.run(
      `INSERT INTO assets (id, project_id, family, kind, name, created_at, updated_at)
       VALUES (:id, :p, :family, :kind, :name, :now, :now)`,
      { id, p: input.projectId, family: input.family, kind: input.kind, name: input.name, now },
    );
    return getAsset(db, input.projectId, id);
  });
}

export function getAsset(db: Db, projectId: string, assetId: string): AssetView {
  const row = db.get<AssetRow>("SELECT * FROM assets WHERE id = :id AND project_id = :p", { id: assetId, p: projectId });
  if (!row) throw new DomainFailure("not_found", tx("Asset não encontrado neste projeto", "Asset not found in this project"));
  return assetView(row);
}

export function listAssets(db: Db, projectId: string, filter: { family?: AssetFamily } = {}): AssetView[] {
  return db
    .all<AssetRow>(
      `SELECT * FROM assets WHERE project_id = :p AND (:family IS NULL OR family = :family) AND archived_at IS NULL
       ORDER BY updated_at DESC`,
      { p: projectId, family: filter.family ?? null },
    )
    .map(assetView);
}

/** Project-scoped pickers need only the current PNG, not every revision payload and file. */
export function approvedPngSources(db: Db, project: string, purpose: "motion" | "tools") {
  const motion = purpose === "motion";
  return db.all<{ id: string; name: string; report: string | null; fileId: string; sha256: string; metadata: string }>(
    `SELECT r.id, a.name, r.technical_report_json AS report, f.id AS fileId,
            f.blob_sha256 AS sha256, b.metadata_json AS metadata
     FROM assets a
     JOIN asset_revisions r ON r.id=a.approved_revision_id AND r.project_id=a.project_id AND r.asset_id=a.id
     JOIN revision_files f ON f.revision_id=r.id AND f.project_id=r.project_id
       AND ${motion ? "f.file_key='prop'" : `f.id=(
         SELECT x.id FROM revision_files x JOIN blobs y ON y.sha256=x.blob_sha256
         WHERE x.project_id=r.project_id AND x.revision_id=r.id AND y.mime='image/png'
         ORDER BY (x.file_key='prop') DESC, x.role, x.idx LIMIT 1)`}
     JOIN blobs b ON b.sha256=f.blob_sha256 AND b.mime='image/png'
     WHERE a.project_id=:project AND a.archived_at IS NULL AND r.status='approved'
       ${motion ? "AND json_extract(r.technical_report_json,'$.spec.profile')='character'" : ""}
     ORDER BY a.updated_at DESC`, { project },
  );
}

interface RevisionRow {
  id: string;
  asset_id: string;
  project_id: string;
  number: number;
  predecessor_id: string | null;
  style_revision_id: string | null;
  status: "candidate" | "approved" | "rejected";
  schema_version: number;
  payload_json: string;
  payload_digest: string;
  origin: string;
  job_attempt_id: string | null;
  technical_report_json: string | null;
  created_at: string;
}

export interface RevisionFileView {
  id: string;
  role: string;
  idx: number;
  fileKey: string;
  sha256: string;
  mime: string;
  bytes: number;
  metadata: Record<string, unknown>;
}

export interface RevisionView {
  id: string;
  assetId: string;
  projectId: string;
  number: number;
  status: RevisionRow["status"];
  predecessorId: string | null;
  styleRevisionId: string | null;
  payload: unknown;
  payloadDigest: string;
  origin: string;
  jobAttemptId: string | null;
  technicalReport: unknown;
  createdAt: string;
  files: RevisionFileView[];
}

interface FileRow {
  revision_id: string; id: string; role: string; idx: number; file_key: string;
  blob_sha256: string; mime: string; bytes: number; metadata_json: string;
}

const fileQuery = `SELECT f.revision_id, f.id, f.role, f.idx, f.file_key, f.blob_sha256, b.mime, b.bytes, b.metadata_json
  FROM revision_files f JOIN blobs b ON b.sha256 = f.blob_sha256`;

function revisionView(r: RevisionRow, files: FileRow[]): RevisionView {
  return {
    id: r.id,
    assetId: r.asset_id,
    projectId: r.project_id,
    number: r.number,
    status: r.status,
    predecessorId: r.predecessor_id,
    styleRevisionId: r.style_revision_id,
    payload: JSON.parse(r.payload_json),
    payloadDigest: r.payload_digest,
    origin: r.origin,
    jobAttemptId: r.job_attempt_id,
    technicalReport: parseJson(r.technical_report_json),
    createdAt: r.created_at,
    files: files.map((f) => ({
      id: f.id,
      role: f.role,
      idx: f.idx,
      fileKey: f.file_key,
      sha256: f.blob_sha256,
      mime: f.mime,
      bytes: f.bytes,
      metadata: JSON.parse(f.metadata_json),
    })),
  };
}

export function listRevisions(db: Db, projectId: string, assetId: string): RevisionView[] {
  getAsset(db, projectId, assetId);
  const args = { project: projectId, asset: assetId };
  const revisions = db.all<RevisionRow>(
    "SELECT * FROM asset_revisions WHERE project_id = :project AND asset_id = :asset ORDER BY number DESC", args,
  );
  if (!revisions.length) return [];
  const files = db.all<FileRow>(
    `${fileQuery} JOIN asset_revisions r ON r.id = f.revision_id AND r.project_id = f.project_id
     WHERE r.project_id = :project AND r.asset_id = :asset ORDER BY f.revision_id, f.role, f.idx`, args,
  );
  const byRevision = Map.groupBy(files, file => file.revision_id);
  return revisions.map(row => revisionView(row, byRevision.get(row.id) ?? []));
}

export function getRevision(db: Db, projectId: string, revisionId: string): RevisionView {
  const row = db.get<RevisionRow>("SELECT * FROM asset_revisions WHERE id = :id AND project_id = :p", { id: revisionId, p: projectId });
  if (!row) throw new DomainFailure("not_found", tx("Revisão não encontrada neste projeto", "Revision not found in this project"));
  const files = db.all<FileRow>(
    `${fileQuery} WHERE f.project_id = :project AND f.revision_id = :id ORDER BY f.role, f.idx`,
    { project: projectId, id: row.id },
  );
  return revisionView(row, files);
}

/** Load only the selected revision IDs, with all associated files in one project-scoped query. */
export function revisionBatch(db: Db, projectId: string, revisionIds: string[]) {
  const result = new Map<string, RevisionView>();
  if (!revisionIds.length) return result;
  const args = { project: projectId, ids: JSON.stringify([...new Set(revisionIds)]) };
  const rows = db.all<RevisionRow>(`SELECT * FROM asset_revisions
    WHERE project_id=:project AND id IN (SELECT value FROM json_each(:ids))`, args);
  const files = db.all<FileRow>(`${fileQuery}
    WHERE f.project_id=:project AND f.revision_id IN (SELECT value FROM json_each(:ids))
    ORDER BY f.revision_id, f.role, f.idx`, args);
  const byRevision = Map.groupBy(files, file => file.revision_id);
  for (const row of rows) result.set(row.id, revisionView(row, byRevision.get(row.id) ?? []));
  return result;
}

export interface PublishFile {
  /** `fileId` citado no payload (ou papel auxiliar, como `raw`). */
  fileKey: string;
  role: string;
  idx: number;
  blob: BlobRecord;
}

export interface PublishRevisionInput {
  projectId: string;
  assetId: string;
  payload: unknown;
  origin: "import" | "generation" | "edit" | "composition" | "local_process";
  styleRevisionId: string | null;
  predecessorId?: string | null;
  jobAttemptId?: string | null;
  technicalReport?: Record<string, unknown> | null;
  files: PublishFile[];
  edges?: { toRevisionId: string; role: string; ordinal: number; runtime: boolean }[];
}

/**
 * Publica uma revisão CANDIDATA imutável. Bytes já devem estar promovidos no
 * armazenamento; aqui só se gravam vínculos, numa transação curta.
 */
export function publishRevision(db: Db, clock: Clock, input: PublishRevisionInput): RevisionView {
  return db.transaction(() => {
    const asset = getAsset(db, input.projectId, input.assetId);
    if (asset.archivedAt) throw new DomainFailure("validation_failed", tx("Asset arquivado não recebe revisões", "An archived asset does not accept revisions"));
    const parsed = parseRevisionPayload(asset.family, asset.kind, input.payload);
    if (!parsed.success) {
      throw new DomainFailure("validation_failed", tx("Payload incompatível com o tipo do asset", "Payload does not match the asset kind"), { issues: parsed.issues.slice(0, 20) });
    }

    // Todo arquivo citado no payload precisa de vínculo; retângulos cabem na imagem.
    const byKey = new Map(input.files.map((f) => [f.fileKey, f]));
    for (const ref of entryRefs(parsed.entry).files) {
      const file = byKey.get(ref.fileId);
      if (!file) throw new DomainFailure("validation_failed", tx(`Payload cita arquivo sem vínculo: ${ref.fileId}`, `Payload cites an unlinked file: ${ref.fileId}`));
      if (file.blob.modality !== ref.modality) {
        throw new DomainFailure("validation_failed", tx(`${ref.fileId} é ${file.blob.modality}; esperado ${ref.modality}`, `${ref.fileId} is ${file.blob.modality}; expected ${ref.modality}`));
      }
      const { width, height } = file.blob.metadata as { width?: number; height?: number };
      if (ref.rect && width && height && (ref.rect[0] + ref.rect[2] > width || ref.rect[1] + ref.rect[3] > height)) {
        throw new DomainFailure("validation_failed", tx(`Retângulo [${ref.rect.join(", ")}] excede ${width}×${height} de ${ref.fileId}`, `Rectangle [${ref.rect.join(", ")}] exceeds ${width}×${height} of ${ref.fileId}`));
      }
    }

    const number = (db.get<{ n: number }>("SELECT COALESCE(MAX(number), 0) + 1 AS n FROM asset_revisions WHERE asset_id = :a", { a: asset.id })?.n ?? 1);
    const id = newId("rev");
    const now = iso(clock.now());
    db.run(
      `INSERT INTO asset_revisions (id, asset_id, project_id, number, predecessor_id, style_revision_id, status, schema_version,
         payload_json, payload_digest, origin, job_attempt_id, technical_report_json, created_at)
       VALUES (:id, :asset, :p, :n, :pred, :style, 'candidate', 1, :payload, :digest, :origin, :attempt, :report, :now)`,
      {
        id,
        asset: asset.id,
        p: input.projectId,
        n: number,
        pred: input.predecessorId ?? asset.approvedRevisionId,
        style: input.styleRevisionId,
        payload: JSON.stringify(parsed.entry.payload),
        digest: canonicalDigest(parsed.entry.payload),
        origin: input.origin,
        attempt: input.jobAttemptId ?? null,
        report: input.technicalReport ? JSON.stringify(input.technicalReport) : null,
        now,
      },
    );
    for (const f of input.files) {
      recordBlob(db, clock, f.blob);
      db.run(
        `INSERT INTO revision_files (id, revision_id, project_id, role, idx, file_key, blob_sha256)
         VALUES (:id, :rev, :p, :role, :idx, :key, :sha)`,
        { id: newId("fil"), rev: id, p: input.projectId, role: f.role, idx: f.idx, key: f.fileKey, sha: f.blob.sha256 },
      );
    }
    for (const e of collectEdges(parsed.entry, input.edges ?? [])) {
      const target = db.get<{ id: string }>("SELECT id FROM asset_revisions WHERE id = :id AND project_id = :p", { id: e.toRevisionId, p: input.projectId });
      if (!target) {
        // Vínculo editorial do payload pode apontar para fora (ex.: pacote reaberto sem a origem): fica só como proveniência.
        if (e.derived && !e.runtime) continue;
        throw new DomainFailure("validation_failed", tx(`Payload cita revisão inexistente neste projeto: ${e.toRevisionId}`, `Payload cites a revision that does not exist in this project: ${e.toRevisionId}`), { role: e.role });
      }
      db.run(
        `INSERT INTO revision_edges (from_revision_id, to_revision_id, project_id, role, ordinal, runtime)
         VALUES (:from, :to, :p, :role, :ordinal, :runtime)`,
        { from: id, to: e.toRevisionId, p: input.projectId, role: e.role, ordinal: e.ordinal, runtime: e.runtime ? 1 : 0 },
      );
    }
    db.run("UPDATE assets SET updated_at = :now WHERE id = :id", { now, id: asset.id });
    return getRevision(db, input.projectId, id);
  });
}

/**
 * Arestas da revisão: as derivadas do payload (dependências runtime e vínculos
 * editoriais) mais as editoriais explícitas, deduplicadas por papel e alvo.
 */
function collectEdges(entry: ManifestEntry, explicit: NonNullable<PublishRevisionInput["edges"]>) {
  const byKey = new Map<string, { toRevisionId: string; role: string; runtime: boolean; derived: boolean }>();
  for (const ref of entryRefs(entry).revisions) {
    const key = `${ref.role}|${ref.revisionId}`;
    const prev = byKey.get(key);
    byKey.set(key, { toRevisionId: ref.revisionId, role: ref.role, runtime: (prev?.runtime ?? false) || ref.runtime, derived: true });
  }
  for (const e of explicit) {
    const key = `${e.role}|${e.toRevisionId}`;
    if (!byKey.has(key)) byKey.set(key, { toRevisionId: e.toRevisionId, role: e.role, runtime: e.runtime, derived: false });
  }
  const ordinals = new Map<string, number>();
  return [...byKey.values()].map((e) => {
    const ordinal = ordinals.get(e.role) ?? 0;
    ordinals.set(e.role, ordinal + 1);
    return { ...e, ordinal };
  });
}

// ---------------------------------------------------------------------------
// Pareceres
// ---------------------------------------------------------------------------

export interface ReviewInput {
  projectId: string;
  assetId: string;
  revisionId: string;
  decision: "approve" | "reject" | "promote";
  reason: string | null;
  /** Revisão ativa vista pelo artista; divergência = outra aba mudou o asset. */
  expectedActiveRevisionId: string | null;
}

export interface ReviewResult {
  asset: AssetView;
  revision: RevisionView;
  /** Derivados que citam a revisão ativa anterior e podem precisar de atualização. */
  affectedDependents: { revisionId: string; assetId: string; role: string }[];
}

export function reviewRevision(db: Db, clock: Clock, input: ReviewInput, context: boolean | "reference" = false): ReviewResult {
  return db.transaction(() => {
    const asset = getAsset(db, input.projectId, input.assetId);
    const revision = db.get<RevisionRow>("SELECT * FROM asset_revisions WHERE id = :id AND asset_id = :a", { id: input.revisionId, a: asset.id });
    if (!revision) throw new DomainFailure("not_found", tx("Revisão não pertence a este asset", "Revision does not belong to this asset"));
    const report = parseJson<{ revisionSet?: string; referencePlan?: unknown }>(revision.technical_report_json);
    if (report?.referencePlan && revision.status !== "approved" && context !== "reference")
      throw new DomainFailure("revision_conflict", "Review this candidate with its reference in the workspace.");
    if (context !== true && report?.revisionSet && revision.status === "candidate")
      throw new DomainFailure("revision_conflict","Apply this candidate as part of its complete set.");
    const edit = parseJson<{ workspaceEdit?: {version?:number;machinePassed:boolean;sourceRevisionId:string;expectedActiveRevisionId?:string} }>(revision.technical_report_json)?.workspaceEdit;
    if(edit?.version===2 && revision.status==="approved" && asset.approvedRevisionId===revision.id && input.decision!=="reject"){
      return {asset,revision:getRevision(db,input.projectId,revision.id),affectedDependents:[]};
    }
    if (asset.approvedRevisionId !== input.expectedActiveRevisionId) {
      if(edit)observe("revision.reviewed",{assetId:asset.id,revisionId:revision.id,reason:"edit_conflict",outcome:"failed"});
      throw new DomainFailure("revision_conflict", tx("A revisão ativa mudou desde que esta tela foi aberta", "The active revision changed since this screen was opened"), {
        currentActiveRevisionId: asset.approvedRevisionId,
        expectedActiveRevisionId: input.expectedActiveRevisionId,
      });
    }
    const previous = asset.approvedRevisionId;
    const base = edit?.version === 2 ? edit.expectedActiveRevisionId : edit?.sourceRevisionId;
    if (edit && input.decision === "approve" &&
      (!edit.machinePassed || base !== previous || revision.status !== "candidate")) {
      throw new DomainFailure("revision_conflict", "Only a verified candidate based on the current revision can be adopted.");
    }
    const now = iso(clock.now());

    if (input.decision === "reject") {
      if (revision.id === previous) throw new DomainFailure("validation_failed", tx("A revisão ativa não pode ser reprovada; promova outra antes", "The active revision cannot be rejected; promote another one first"));
      if (!input.reason) throw new DomainFailure("validation_failed", tx("Reprovação exige motivo", "Rejecting requires a reason"));
      db.run("UPDATE asset_revisions SET status = 'rejected' WHERE id = :id", { id: revision.id });
    } else {
      if (input.decision === "promote" && revision.status !== "approved") {
        throw new DomainFailure("validation_failed", tx("Só uma revisão já aprovada pode ser promovida a ativa", "Only an approved revision can be promoted to active"));
      }
      db.run("UPDATE asset_revisions SET status = 'approved' WHERE id = :id", { id: revision.id });
      db.run("UPDATE assets SET approved_revision_id = :rev, updated_at = :now WHERE id = :id", { rev: revision.id, now, id: asset.id });
    }
    db.run(
      `INSERT INTO reviews (id, asset_id, revision_id, decision, reason, technical_report_json, created_at)
       VALUES (:id, :a, :rev, :d, :reason, :report, :now)`,
      { id: newId("rvw"), a: asset.id, rev: revision.id, d: input.decision, reason: input.reason, report: revision.technical_report_json, now },
    );
    const affectedDependents =
      previous && previous !== revision.id && input.decision !== "reject"
        ? db.all<{ revisionId: string; assetId: string; role: string }>(
            `SELECT e.from_revision_id AS revisionId, r.asset_id AS assetId, e.role FROM revision_edges e
             JOIN asset_revisions r ON r.id = e.from_revision_id WHERE e.to_revision_id = :prev`,
            { prev: previous },
          )
        : [];
    if (edit) observe("revision.reviewed", { assetId: asset.id, revisionId: revision.id, outcome: input.decision === "reject" ? "cancelled" : "passed" });
    return { asset: getAsset(db, input.projectId, asset.id), revision: getRevision(db, input.projectId, revision.id), affectedDependents };
  });
}

/** Origem de cada revisão do asset: de quais revisões ela depende (referências, peças, derivação). */
export function assetLineage(db: Db, projectId: string, assetId: string) {
  getAsset(db, projectId, assetId);
  const rows = db.all<{ fromId: string; revisionId: string; assetId: string; assetName: string; number: number; role: string; runtime: number }>(
    `SELECT e.from_revision_id AS fromId, e.to_revision_id AS revisionId, a.id AS assetId, a.name AS assetName, t.number, e.role, e.runtime
     FROM revision_edges e
     JOIN asset_revisions f ON f.id = e.from_revision_id
     JOIN asset_revisions t ON t.id = e.to_revision_id
     JOIN assets a ON a.id = t.asset_id
     WHERE f.asset_id = :asset AND e.project_id = :p
     ORDER BY e.from_revision_id, e.ordinal`,
    { asset: assetId, p: projectId },
  );
  const lineage: Record<string, { revisionId: string; assetId: string; assetName: string; number: number; role: string; runtime: boolean }[]> = {};
  for (const r of rows) (lineage[r.fromId] ??= []).push({ revisionId: r.revisionId, assetId: r.assetId, assetName: r.assetName,
    number: r.number, role: r.role, runtime: r.runtime === 1 });
  return lineage;
}

/** UNION (not UNION ALL) bounds traversal even when imported metadata contains cycles. */
export function revisionDependencies(db: Db, projectId: string, revisionId: string) {
  getRevision(db, projectId, revisionId);
  return db.all<Omit<RevisionDependency, "direct" | "active"> & { direct: number }>(
    `WITH RECURSIVE reachable(id) AS (
       SELECT :root
       UNION
       SELECT e.to_revision_id FROM reachable d
       JOIN revision_edges e ON e.from_revision_id = d.id WHERE e.project_id = :project
     )
     SELECT r.id AS revisionId, r.asset_id AS assetId, a.name AS assetName, r.number,
            current.id AS activeRevisionId, current.number AS activeNumber,
            EXISTS(SELECT 1 FROM revision_edges e WHERE e.from_revision_id = :root
              AND e.project_id = :project AND e.to_revision_id = r.id) AS direct
     FROM reachable d JOIN asset_revisions r ON r.id = d.id
     JOIN assets a ON a.id = r.asset_id AND a.project_id = :project
     LEFT JOIN asset_revisions current ON current.id = a.approved_revision_id
       AND current.asset_id = a.id AND current.project_id = :project
     WHERE r.project_id = :project AND r.id <> :root ORDER BY a.name, r.asset_id, r.number`,
    { root: revisionId, project: projectId },
  ).map(row => ({ ...row, active: row.activeRevisionId === row.revisionId, direct: Boolean(row.direct) }));
}

export function revisionDependents(db: Db, projectId: string, revisionId: string) {
  getRevision(db, projectId, revisionId);
  return db.all<{ revisionId: string; assetId: string; role: string; runtime: number }>(
    `SELECT e.from_revision_id AS revisionId, r.asset_id AS assetId, e.role, e.runtime FROM revision_edges e
     JOIN asset_revisions r ON r.id = e.from_revision_id WHERE e.to_revision_id = :id`,
    { id: revisionId },
  );
}

// ---------------------------------------------------------------------------
// Rascunhos versionados (duas abas)
// ---------------------------------------------------------------------------

export function getDraft(db: Db, projectId: string, assetId: string): { version: number; payload: unknown } | null {
  getAsset(db, projectId, assetId);
  const row = db.get<{ version: number; payload_json: string }>("SELECT version, payload_json FROM asset_drafts WHERE asset_id = :a", { a: assetId });
  return row ? { version: row.version, payload: JSON.parse(row.payload_json) } : null;
}

export function saveDraft(db: Db, clock: Clock, input: { projectId: string; assetId: string; expectedVersion: number; payload: unknown }) {
  return db.transaction(() => {
    const current = getDraft(db, input.projectId, input.assetId);
    const currentVersion = current?.version ?? 0;
    if (currentVersion !== input.expectedVersion) {
      throw new DomainFailure("revision_conflict", tx("O rascunho foi alterado em outra aba", "The draft was changed in another tab"), { currentVersion, expectedVersion: input.expectedVersion });
    }
    const version = currentVersion + 1;
    db.run(
      `INSERT INTO asset_drafts (asset_id, version, payload_json, updated_at) VALUES (:a, :v, :payload, :now)
       ON CONFLICT (asset_id) DO UPDATE SET version = :v, payload_json = :payload, updated_at = :now`,
      { a: input.assetId, v: version, payload: JSON.stringify(input.payload), now: iso(clock.now()) },
    );
    return { version, payload: input.payload };
  });
}

// ---------------------------------------------------------------------------
// Uploads
// ---------------------------------------------------------------------------

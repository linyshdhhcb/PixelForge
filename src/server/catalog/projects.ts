import { tx } from "@/i18n/locales";
import { StylePayload, StyleLocks, StyleLock } from "@/contracts/style";
import { lockedChanges } from "@/domain/production/style-locks";
import type { PixelEnginePreference } from "@/contracts/asset-plan";
import { canonicalDigest } from "@/domain/canonical-json";
import { defaultStyle } from "@/domain/style-presets";
import type { Db } from "../db/connection";
import { DomainFailure } from "../errors";
import { validateStyleReferences } from "../project-workspace/workspace-style";
import { type Clock, iso, newId } from "../util";
import { libraryMembership, visibleLibrary } from "./library-membership";

interface ProjectRow {
  id: string;
  name: string;
  active_style_revision_id: string | null;
  pixel_engine_preference: PixelEnginePreference;
  created_at: string;
  updated_at: string;
}

export interface ProjectView {
  id: string;
  name: string;
  activeStyleRevisionId: string | null;
  pixelEnginePreference: PixelEnginePreference;
  createdAt: string;
  updatedAt: string;
}

const projectView = (r: ProjectRow): ProjectView => ({
  id: r.id,
  name: r.name,
  activeStyleRevisionId: r.active_style_revision_id,
  pixelEnginePreference: r.pixel_engine_preference ?? "auto",
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export function createProject(db: Db, clock: Clock, input: { name: string; style?: StylePayload; pixelEnginePreference?: PixelEnginePreference }): ProjectView {
  const style = StylePayload.parse(input.style ?? defaultStyle());
  return db.transaction(() => {
    const id = newId("prj");
    const styleId = newId("sty");
    const now = iso(clock.now());
    db.run("INSERT INTO projects (id, name, active_style_revision_id, created_at, updated_at) VALUES (:id, :name, :style, :now, :now)", {
      id,
      name: input.name,
      style: styleId,
      now,
    });
    validateStyleReferences(db,id,style);
    if (input.pixelEnginePreference && input.pixelEnginePreference !== "auto") {
      db.run("UPDATE projects SET pixel_engine_preference=:engine WHERE id=:id", { id, engine: input.pixelEnginePreference });
    }
    db.run(
      `INSERT INTO style_revisions (id, project_id, number, status, payload_json, payload_digest, created_at, approved_at)
       VALUES (:id, :p, 1, 'approved', :payload, :digest, :now, :now)`,
      { id: styleId, p: id, payload: JSON.stringify(style), digest: canonicalDigest(style), now },
    );
    return getProject(db, id);
  });
}

export function renameProject(db: Db, clock: Clock, projectId: string, name: string, expectedName: string) {
  return db.transaction(() => {
    const project = getProject(db, projectId);
    if (project.name === name) return project;
    if (project.name !== expectedName) throw new DomainFailure("revision_conflict", "The project name changed.");
    db.run("UPDATE projects SET name=:name, updated_at=:now WHERE id=:id", { id: projectId, name, now: iso(clock.now()) });
    return getProject(db, projectId);
  });
}

export function setProjectPixelEngine(db: Db, clock: Clock, projectId: string, engine: PixelEnginePreference, expected: PixelEnginePreference) {
  return db.transaction(() => {
    const existing = getProject(db, projectId);
    if (existing.pixelEnginePreference === engine) return existing;
    if (existing.pixelEnginePreference !== expected) {
      throw new DomainFailure("revision_conflict", "The project's pixel engine preference changed.");
    }
    db.run("UPDATE projects SET pixel_engine_preference=:engine, updated_at=:now WHERE id=:id",
      { id: projectId, engine, now: iso(clock.now()) });
    return getProject(db, projectId);
  });
}

export function listProjects(db: Db) {
  const rows = db.all<ProjectRow & { active_jobs:number; activity: string; sample_kind:"demo"|"example"|"recipe"|null; asset_count: number; cover_file_id: string | null }>(
    `WITH ${libraryMembership}, project_asset_counts AS (
       SELECT project_id, COUNT(*) AS asset_count FROM library_members GROUP BY project_id
     )
     SELECT p.*,
       (SELECT count(*) FROM jobs WHERE project_id=p.id AND state IN ('queued','running')) AS active_jobs,
       CASE WHEN NOT EXISTS(SELECT 1 FROM asset_plans WHERE project_id=p.id) THEN
        CASE WHEN EXISTS(SELECT 1 FROM recipe_imports WHERE project_id=p.id) THEN 'recipe'
        WHEN EXISTS(SELECT 1 FROM asset_revisions r WHERE r.project_id=p.id AND json_extract(r.technical_report_json,'$.example')=1)
        THEN CASE WHEN EXISTS(SELECT 1 FROM asset_revisions s WHERE s.project_id=p.id AND json_extract(s.technical_report_json,'$.starterScene')=1) THEN 'demo' ELSE 'example' END END
       END AS sample_kind,
       MAX(p.updated_at,
         COALESCE((SELECT MAX(created_at) FROM asset_plans WHERE project_id = p.id), ''),
         COALESCE((SELECT MAX(updated_at) FROM jobs WHERE project_id = p.id AND kind = 'generation'), ''),
         COALESCE((SELECT MAX(updated_at) FROM assets WHERE project_id = p.id), '')) AS activity,
       COALESCE(counts.asset_count, 0) AS asset_count,
       (SELECT f.id FROM assets a
         JOIN revision_files f ON f.revision_id = a.approved_revision_id AND f.project_id = a.project_id
         JOIN blobs b ON b.sha256 = f.blob_sha256
         WHERE a.project_id = p.id AND a.archived_at IS NULL AND b.mime = 'image/png'
         ORDER BY a.updated_at DESC, a.id, CASE f.role WHEN 'normalized' THEN 0 WHEN 'preview' THEN 1 ELSE 2 END, f.idx, f.id
         LIMIT 1) AS cover_file_id
     FROM projects p LEFT JOIN project_asset_counts counts ON counts.project_id = p.id
     ORDER BY activity DESC, p.created_at DESC, p.id`, { project: null, ...visibleLibrary },
  );
  return rows.map(row => ({ ...projectView(row), ...(row.sample_kind && {sample:row.sample_kind}), lastActivityAt: row.activity, ...(row.active_jobs?{activeJobs:row.active_jobs}:{}), assetCount: row.asset_count, coverFileId: row.cover_file_id }));
}

export function getProject(db: Db, projectId: string): ProjectView {
  const row = db.get<ProjectRow>("SELECT * FROM projects WHERE id = :id", { id: projectId });
  if (!row) throw new DomainFailure("not_found", tx("Projeto não encontrado", "Project not found"));
  return projectView(row);
}

export interface StyleRevisionView {
  id: string;
  projectId: string;
  number: number;
  status: string;
  payload: StylePayload;
  payloadDigest: string;
  createdAt: string;
}

export function getStyleRevision(db: Db, projectId: string, styleRevisionId: string): StyleRevisionView {
  const row = db.get<{ id: string; project_id: string; number: number; status: string; payload_json: string; payload_digest: string; created_at: string }>(
    "SELECT * FROM style_revisions WHERE id = :id AND project_id = :p",
    { id: styleRevisionId, p: projectId },
  );
  if (!row) throw new DomainFailure("not_found", tx("Revisão de estilo não encontrada neste projeto", "Style revision not found in this project"));
  return {
    id: row.id,
    projectId: row.project_id,
    number: row.number,
    status: row.status,
    payload: JSON.parse(row.payload_json),
    payloadDigest: row.payload_digest,
    createdAt: row.created_at,
  };
}

/**
 * Nova revisão do guia de estilo, aprovada e ativa. Revisões antigas ficam
 * (assets já publicados apontam para elas); a edição concorrente é recusada.
 */
export function publishStyleRevision(db: Db, clock: Clock, projectId: string, input: { payload: unknown; expectedActiveStyleRevisionId: string | null }, analyzed=false): StyleRevisionView {
  return saveStyle(db, clock, projectId, input, analyzed, false);
}

export function setStyleLocks(db: Db, clock: Clock, projectId: string, expected: string, keys: StyleLock[]) {
  const current = getStyleRevision(db, projectId, expected);
  const locks = StyleLocks.parse(keys);
  const payload = structuredClone(current.payload);
  if (locks.length) payload.locks = StyleLock.options.filter(k => locks.includes(k));
  else delete payload.locks;
  return saveStyle(db, clock, projectId, { payload, expectedActiveStyleRevisionId: expected }, false, true);
}

function saveStyle(db: Db, clock: Clock, projectId: string,
  input: { payload: unknown; expectedActiveStyleRevisionId: string | null }, analyzed: boolean, updatingLocks: boolean) {
  const style = StylePayload.parse(input.payload);
  return db.transaction(() => {
    const project = getProject(db, projectId);
    if (project.activeStyleRevisionId !== input.expectedActiveStyleRevisionId) {
      throw new DomainFailure("revision_conflict", tx("O guia de estilo mudou em outra aba; recarregue antes de salvar", "The style guide changed in another tab; reload before saving"));
    }
    const active = project.activeStyleRevisionId ? getStyleRevision(db, projectId, project.activeStyleRevisionId) : null;
    if (active && !updatingLocks) {
      const fields = lockedChanges(active.payload, style);
      if (fields.length) throw new DomainFailure("revision_conflict", "Unlock these style fields before editing",
        { reason: "style_locked", fields });
    }
    validateStyleReferences(db, projectId, style);
    if(!analyzed&&style.references.some(r=>r.proof)){
      const trusted = active?.payload.references ?? [];
      for(const ref of style.references)if(ref.proof&&!trusted.some(r=>r.revisionId===ref.revisionId&&r.proof&&canonicalDigest(r.proof)===canonicalDigest(ref.proof)))
        throw new DomainFailure("validation_failed","Use the reference route to register or update a reference.");
    }
    const digest = canonicalDigest(style);
    if (active?.payloadDigest === digest) return active;
    const number = (db.get<{ n: number }>("SELECT COALESCE(MAX(number), 0) AS n FROM style_revisions WHERE project_id = :p", { p: projectId })?.n ?? 0) + 1;
    const id = newId("sty");
    const now = iso(clock.now());
    db.run(
      `INSERT INTO style_revisions (id, project_id, number, status, payload_json, payload_digest, created_at, approved_at)
       VALUES (:id, :p, :n, 'approved', :payload, :digest, :now, :now)`,
      { id, p: projectId, n: number, payload: JSON.stringify(style), digest, now },
    );
    db.run("UPDATE projects SET active_style_revision_id = :id, updated_at = :now WHERE id = :p", { id, p: projectId, now });
    return getStyleRevision(db, projectId, id);
  });
}

// ---------------------------------------------------------------------------
// Assets e revisões
// ---------------------------------------------------------------------------

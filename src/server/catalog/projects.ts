import { tx } from "@/i18n/locales";
import { StylePayload } from "@/contracts";
import { canonicalDigest } from "@/domain/canonical-json";
import { defaultStyle } from "@/domain/style-presets";
import type { Db } from "../db/connection";
import { DomainFailure } from "../errors";
import { type Clock, iso, newId } from "../util";

interface ProjectRow {
  id: string;
  name: string;
  active_style_revision_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProjectView {
  id: string;
  name: string;
  activeStyleRevisionId: string | null;
  createdAt: string;
  updatedAt: string;
}

const projectView = (r: ProjectRow): ProjectView => ({
  id: r.id,
  name: r.name,
  activeStyleRevisionId: r.active_style_revision_id,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export function createProject(db: Db, clock: Clock, input: { name: string; style?: StylePayload }): ProjectView {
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
    db.run(
      `INSERT INTO style_revisions (id, project_id, number, status, payload_json, payload_digest, created_at, approved_at)
       VALUES (:id, :p, 1, 'approved', :payload, :digest, :now, :now)`,
      { id: styleId, p: id, payload: JSON.stringify(style), digest: canonicalDigest(style), now },
    );
    return getProject(db, id);
  });
}

export function listProjects(db: Db): ProjectView[] {
  return db.all<ProjectRow>("SELECT * FROM projects ORDER BY updated_at DESC").map(projectView);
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
export function publishStyleRevision(db: Db, clock: Clock, projectId: string, input: { payload: unknown; expectedActiveStyleRevisionId: string | null }): StyleRevisionView {
  const style = StylePayload.parse(input.payload);
  return db.transaction(() => {
    const project = getProject(db, projectId);
    if (project.activeStyleRevisionId !== input.expectedActiveStyleRevisionId) {
      throw new DomainFailure("revision_conflict", tx("O guia de estilo mudou em outra aba; recarregue antes de salvar", "The style guide changed in another tab; reload before saving"));
    }
    const digest = canonicalDigest(style);
    if (project.activeStyleRevisionId && getStyleRevision(db, projectId, project.activeStyleRevisionId).payloadDigest === digest) {
      return getStyleRevision(db, projectId, project.activeStyleRevisionId); // nada mudou
    }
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


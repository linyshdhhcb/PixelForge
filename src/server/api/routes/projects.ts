import type { FastifyInstance } from "fastify";
import { removeProject } from "../../catalog/project-removal";
import { renameProject } from "../../catalog/projects";
import { DomainFailure } from "../../errors";
import { addObservationFields, observe } from "../../observability";
import { z } from "zod";
import { Id } from "@/contracts";
import {
  createProject, getProject, getStyleRevision, listProjects, publishStyleRevision,
} from "../../catalog/catalog";
import { readJson } from "../../http";
import { styleReferences } from "../../generation/workspace-style";
import type { Studio } from "../../studio";
import type { ProjectRoute } from "./types";

const ProjectBody = z.strictObject({ name: z.string().trim().min(1).max(120) });
const StyleBody = z.strictObject({ payload: z.unknown(), expectedActiveStyleRevisionId: Id.nullable() });

export function registerProjectRoutes(app: FastifyInstance, studio: Studio): void {
  app.get("/api/v1/projects", req => ({ projects: listProjects(studio.db), canManage: req.headers["x-pixelforge-public-proxy"] !== "1" }));
  app.post("/api/v1/projects", (req, reply) => {
    const body = readJson(req, ProjectBody);
    const project = createProject(studio.db, studio.clock, body);
    addObservationFields({ projectId: project.id });
    return reply.code(201).send({ project });
  });

  const project = "/api/v1/projects/:projectId";
  const currentName = z.strictObject({ expectedName: ProjectBody.shape.name });
  app.patch<ProjectRoute>(project, req => {
    if (req.headers["x-pixelforge-public-proxy"] === "1") throw new DomainFailure("capability_missing", "Project management requires a local workspace.");
    const body = readJson(req, currentName.extend(ProjectBody.shape));
    const updated = renameProject(studio.db, studio.clock, req.params.projectId, body.name, body.expectedName);
    observe("project.renamed", { outcome: "ok" });
    return { project: updated };
  });
  app.delete<ProjectRoute>(project, async req => {
    if (req.headers["x-pixelforge-public-proxy"] === "1") throw new DomainFailure("capability_missing", "Project management requires a local workspace.");
    const body = readJson(req, currentName);
    await removeProject(studio, req.params.projectId, body.expectedName);
    return { deleted: true };
  });
  app.get<ProjectRoute>(project, ({ params: { projectId } }) => {
    const current = getProject(studio.db, projectId);
    const style = current.activeStyleRevisionId
      ? getStyleRevision(studio.db, current.id, current.activeStyleRevisionId)
      : null;
    return { project: current, style };
  });
  app.put<ProjectRoute>(`${project}/style`, (req) => {
    const body = readJson(req, StyleBody);
    return { style: publishStyleRevision(studio.db, studio.clock, req.params.projectId, body) };
  });
  app.get<{ Params: ProjectRoute["Params"] & { revisionId: string } }>(`${project}/style/:revisionId`, ({ params }) => {
    const style = getStyleRevision(studio.db, params.projectId, params.revisionId);
    return { style, references: styleReferences(studio.db, params.projectId, style.payload) };
  });
}

import type { FastifyInstance } from "fastify";
import { addObservationFields } from "../../observability";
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
  app.get("/api/v1/projects", () => ({ projects: listProjects(studio.db) }));
  app.post("/api/v1/projects", (req, reply) => {
    const body = readJson(req, ProjectBody);
    const project = createProject(studio.db, studio.clock, body);
    addObservationFields({ projectId: project.id });
    return reply.code(201).send({ project });
  });

  const project = "/api/v1/projects/:projectId";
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

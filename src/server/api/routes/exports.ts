import { createReadStream } from "node:fs";
import type { FastifyInstance } from "fastify";
import { tx } from "@/i18n/locales";
import { DomainFailure } from "../../errors";
import { CreateExportInput, exportFilePath, getExport, listExports, requestExport } from "../../export/exports";
import type { Studio } from "../../studio";
import { readJson } from "../../http";
import type { ExportRoute, ProjectRoute } from "./types";

export function registerExportRoutes(app: FastifyInstance, studio: Studio): void {
  const project = "/api/v1/projects/:projectId";
  const exportItem = `${project}/exports/:exportId`;
  app.get<ProjectRoute>(`${project}/exports`, ({ params }) => ({
    exports: listExports(studio.db, params.projectId),
  }));
  app.post<ProjectRoute>(`${project}/exports`, (req, reply) => {
    const body = readJson(req, CreateExportInput);
    const key = req.headers["idempotency-key"];
    const result = requestExport(
      studio,
      req.params.projectId,
      body,
      typeof key === "string" ? key.trim() || undefined : undefined,
    );
    return reply.code(202)
      .header("location", `/api/v1/projects/${req.params.projectId}/exports/${result.export.id}`)
      .send(result);
  });
  app.get<ExportRoute>(exportItem, ({ params: { projectId, exportId } }) => ({
    export: getExport(studio.db, projectId, exportId),
  }));
  app.get<ExportRoute>(`${exportItem}/download`, ({ params: { projectId, exportId } }, reply) => {
    const view = getExport(studio.db, projectId, exportId);
    if (view.state !== "ready") {
      throw new DomainFailure("not_found", tx("Pacote ainda não está pronto", "Package is not ready yet"));
    }
    return reply.headers({
      "content-type": "application/zip",
      "content-length": String(view.bytes),
      "content-disposition": `attachment; filename="${view.fileName}"`,
      etag: `"${view.zipSha256}"`,
      "x-content-type-options": "nosniff",
    }).send(createReadStream(exportFilePath(studio.config.paths.exports, view)));
  });
}

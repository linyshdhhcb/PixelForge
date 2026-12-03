import { createReadStream } from "node:fs";
import Fastify from "fastify";
import { z } from "zod";
import { AssetFamily, Id } from "@/contracts";
import { tx } from "@/i18n/locales";
import {
  assetLineage, createAsset, createProject, getAsset, getProject, getStyleRevision, listAssets,
  listProjects, listRevisions, publishStyleRevision, resolveMedia, reviewRevision,
} from "./catalog/catalog";
import { DomainFailure } from "./errors";
import { CreateExportInput, exportFilePath, getExport, listExports, requestExport } from "./export/exports";
import { EXPORT_PROFILES } from "./export/profiles";
import { configureHttp, MAX_JSON_BYTES, readJson } from "./http";
import { CreateAssetInput, health, jobView } from "./services";
import type { Studio } from "./studio";

type ProjectRoute = { Params: { projectId: string } };
type AssetRoute = { Params: ProjectRoute["Params"] & { assetId: string } };
type JobRoute = { Params: ProjectRoute["Params"] & { jobId: string } };
type ExportRoute = { Params: ProjectRoute["Params"] & { exportId: string } };
type MediaRoute = { Params: ProjectRoute["Params"] & { fileId: string }; Querystring: { variant?: string } };
type AssetListRoute = ProjectRoute & { Querystring: { family?: string } };

const ProjectBody = z.strictObject({ name: z.string().trim().min(1).max(120) });
const StyleBody = z.strictObject({ payload: z.unknown(), expectedActiveStyleRevisionId: Id.nullable() });
const ReviewBody = z.strictObject({
  revisionId: Id,
  decision: z.enum(["approve", "reject", "promote"]),
  reason: z.string().trim().max(1000).nullable().default(null),
  expectedActiveRevisionId: Id.nullable(),
});
const RetryBody = z.strictObject({ acknowledgePossibleCharge: z.boolean().default(false) });

export function buildApi(studio: Studio, { logger = false }: { logger?: boolean } = {}) {
  const app = Fastify({ bodyLimit: MAX_JSON_BYTES, logger });
  const project = "/api/v1/projects/:projectId";
  const asset = `${project}/assets/:assetId`;
  const job = `${project}/jobs/:jobId`;
  const exportItem = `${project}/exports/:exportId`;
  const { db, clock, queue } = studio;
  configureHttp(app);

  app.get("/api/v1/health", () => health(studio));
  app.get("/api/v1/export-profiles", () => ({ profiles: Object.values(EXPORT_PROFILES) }));
  app.get("/api/v1/projects", () => ({ projects: listProjects(db) }));
  app.post("/api/v1/projects", (req, reply) => {
    const body = readJson(req, ProjectBody);
    return reply.code(201).send({ project: createProject(db, clock, body) });
  });
  app.get<ProjectRoute>(project, ({ params: { projectId } }) => {
    const current = getProject(db, projectId);
    const style = current.activeStyleRevisionId ? getStyleRevision(db, current.id, current.activeStyleRevisionId) : null;
    return { project: current, style };
  });
  app.put<ProjectRoute>(`${project}/style`, (req) => {
    const body = readJson(req, StyleBody);
    return { style: publishStyleRevision(db, clock, req.params.projectId, body) };
  });

  app.get<AssetListRoute>(`${project}/assets`, ({ params, query }) => {
    const family = AssetFamily.safeParse(query.family);
    return { assets: listAssets(db, params.projectId, family.success ? { family: family.data } : {}) };
  });
  app.post<ProjectRoute>(`${project}/assets`, (req, reply) => {
    const body = readJson(req, CreateAssetInput);
    return reply.code(201).send({ asset: createAsset(db, clock, { projectId: req.params.projectId, ...body }) });
  });
  app.get<AssetRoute>(asset, ({ params: { projectId, assetId } }) => ({
    asset: getAsset(db, projectId, assetId),
    revisions: listRevisions(db, projectId, assetId),
    lineage: assetLineage(db, projectId, assetId),
  }));
  app.get<AssetRoute>(`${asset}/revisions`, ({ params: { projectId, assetId } }) => ({
    revisions: listRevisions(db, projectId, assetId),
  }));
  app.post<AssetRoute>(`${asset}/reviews`, (req) => {
    const body = readJson(req, ReviewBody);
    return reviewRevision(db, clock, { ...req.params, ...body });
  });
  app.get<MediaRoute>(`${project}/media/:fileId`, (req, reply) => {
    const variant = req.query.variant === "original" ? "original" : "default";
    const media = resolveMedia(db, req.params.projectId, req.params.fileId, variant);
    const etag = `"${media.sha256}"`;
    reply.headers({
      etag,
      "cache-control": "private, max-age=31536000, immutable",
      "content-type": media.mime,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'",
    });
    if (req.headers["if-none-match"] === etag) return reply.code(304).send();
    return reply.send(studio.blobs.stream(media.sha256));
  });

  app.get<JobRoute>(job, ({ params: { projectId, jobId } }) => ({
    job: jobView(studio, queue.getForProject(projectId, jobId)),
  }));
  app.post<JobRoute>(`${job}/cancel`, ({ params: { projectId, jobId } }) => ({
    job: jobView(studio, queue.requestCancel(projectId, jobId)),
  }));
  app.post<JobRoute>(`${job}/retry`, (req) => {
    const body = readJson(req, RetryBody);
    return { job: jobView(studio, queue.retry(req.params.projectId, req.params.jobId, body)) };
  });

  app.get<ProjectRoute>(`${project}/exports`, ({ params }) => ({ exports: listExports(db, params.projectId) }));
  app.post<ProjectRoute>(`${project}/exports`, (req, reply) => {
    const body = readJson(req, CreateExportInput);
    const key = req.headers["idempotency-key"];
    const result = requestExport(studio, req.params.projectId, body, typeof key === "string" ? key.trim() || undefined : undefined);
    return reply.code(202).header("location", `/api/v1/projects/${req.params.projectId}/exports/${result.export.id}`).send(result);
  });
  app.get<ExportRoute>(exportItem, ({ params: { projectId, exportId } }) => ({
    export: getExport(db, projectId, exportId),
  }));
  app.get<ExportRoute>(`${exportItem}/download`, ({ params: { projectId, exportId } }, reply) => {
    const view = getExport(db, projectId, exportId);
    if (view.state !== "ready") throw new DomainFailure("not_found", tx("Pacote ainda não está pronto", "Package is not ready yet"));
    return reply.headers({
      "content-type": "application/zip",
      "content-length": String(view.bytes),
      "content-disposition": `attachment; filename="${view.fileName}"`,
      etag: `"${view.zipSha256}"`,
      "x-content-type-options": "nosniff",
    }).send(createReadStream(exportFilePath(studio.config.paths.exports, view)));
  });

  return app;
}

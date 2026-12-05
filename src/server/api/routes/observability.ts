import type { FastifyInstance, FastifyRequest } from "fastify";
import { LogFilter } from "@/contracts/observability";
import { getProject } from "../../catalog/catalog";
import { HttpError } from "../../http";
import { isLoopback } from "../../runtime-settings";
import type { Studio } from "../../studio";
import type { ProjectRoute } from "./types";

function localOnly(req: FastifyRequest) {
  const host = URL.parse("http://" + (req.headers.host ?? ""))?.hostname;
  const origin = process.env.PIXELFORGE_WEB_ORIGIN;
  if (!isLoopback(host) || req.headers["x-pixelforge-public-proxy"] === "1" ||
    (origin && !isLoopback(URL.parse(origin)?.hostname))) {
    throw new HttpError(403, "forbidden_host", "Execution logs and diagnostics are available in the local workspace.");
  }
}

function filter(req: FastifyRequest) {
  const parsed = LogFilter.safeParse(req.query);
  if (!parsed.success) throw new HttpError(400, "invalid_log_filter", "Invalid log filters");
  return parsed.data;
}

export function registerObservabilityRoutes(app: FastifyInstance, studio: Studio) {
  app.get<ProjectRoute>("/api/v1/projects/:projectId/logs", (req, reply) => {
    localOnly(req);
    reply.header("cache-control", "no-store");
    getProject(studio.db, req.params.projectId);
    return studio.telemetry.list(filter(req), req.params.projectId);
  });
  app.get("/api/v1/diagnostics", (req, reply) => {
    localOnly(req);
    reply.header("cache-control", "no-store");
    return studio.telemetry.diagnostics();
  });
  app.get("/api/v1/diagnostics/logs", (req, reply) => {
    localOnly(req);
    reply.header("cache-control", "no-store");
    return studio.telemetry.list(filter(req));
  });
}

import type { FastifyInstance, FastifyRequest } from "fastify";
import { currentObservation, elapsedMs, newTraceId, runObserved } from "../observability";
import type { Studio } from "../studio";

type RequestLog = { scope: NonNullable<ReturnType<typeof currentObservation>>; started: number; code?: string };
const slowReadMs = 500;
function identifiers(req: FastifyRequest) {
  const params = req.params as { projectId?: string; jobId?: string; planId?: string; fileId?: string } | undefined;
  return {
    projectId: params?.projectId && /^prj_[A-Za-z0-9]{1,64}$/.test(params.projectId) ? params.projectId : undefined,
    jobId: params?.jobId, planId: params?.planId, fileId: params?.fileId,
  };
}

export function observeHttp(app: FastifyInstance, studio: Studio) {
  const logs = new WeakMap<FastifyRequest, RequestLog>();
  app.addHook("onRequest", (req, _reply, done) => {
    runObserved(studio.telemetry, "api", { requestId: newTraceId() }, () => {
      logs.set(req, { scope: currentObservation()!, started: performance.now() });
      done();
    });
  });
  app.addHook("preHandler", (req, _reply, done) => {
    const log = logs.get(req);
    if (!log || !req.routeOptions.url?.includes(":projectId")) return done();
    try {
      linkRequest(studio, req, log.scope.fields);
    } catch {
      // Correlation is best effort. The route retains its own validation and error handling.
    }
    done();
  });
  app.addHook("onError", (req, _reply, error, done) => {
    const log = logs.get(req);
    if (log) log.code = typeof error.code === "string" ? error.code : "internal";
    done();
  });
  app.addHook("onSend", (req, reply, payload, done) => {
    const log = logs.get(req);
    if (log) {
      reply.header("x-pixelforge-trace-id", log.scope.fields.traceId);
      reply.header("x-pixelforge-request-id", log.scope.fields.requestId!);
    }
    done(null, payload);
  });
  app.addHook("onResponse", (req, reply, done) => {
    const log = logs.get(req);
    const route = req.routeOptions.url;
    const status = reply.statusCode;
    const read = req.method === "GET" || req.method === "HEAD";
    const download = route?.endsWith("/download") ?? false;
    const quiet = route === "/api/v1/health" || route?.includes("/diagnostics") || route?.endsWith("/logs");
    if (log && !quiet) {
      const duration = elapsedMs(log.started);
      if (status >= 400 || !read || download || duration >= slowReadMs) {
        studio.telemetry.write("api", "api.request", log.scope.fields, {
          route, method: req.method, httpStatus: status, code: log.code, outcome: status >= 400 ? "failed" : "ok",
        }, status >= 500 ? "error" : status >= 400 ? "warn" : "info", duration);
      }
    }
    done();
  });
}

function linkRequest(studio: Studio, req: FastifyRequest, fields: RequestLog["scope"]["fields"]) {
  const { projectId, jobId, planId, fileId } = identifiers(req);
  if (!projectId) return;

  fields.projectId = projectId;
  const related = jobId ? studio.db.get<{ trace_id: string | null; id: string; plan_id: string | null }>(
    `SELECT trace_id, id, json_extract(request_json, '$.planId') AS plan_id
     FROM jobs WHERE project_id = :project AND id = :id`, { project: projectId, id: jobId })
    : fileId ? studio.db.get<{ trace_id: string | null; id: string; plan_id: string | null }>(
      `SELECT j.trace_id, j.id, json_extract(j.request_json, '$.planId') AS plan_id
       FROM revision_files f JOIN asset_revisions r ON r.id = f.revision_id AND r.project_id = f.project_id
       JOIN job_attempts a ON a.id = r.job_attempt_id JOIN jobs j ON j.id = a.job_id AND j.project_id = f.project_id
       WHERE f.project_id = :project AND f.id = :id`, { project: projectId, id: fileId }) : undefined;
  if (related) {
    if (related.trace_id) fields.traceId = related.trace_id;
    fields.jobId = related.id;
    if (related.plan_id) fields.planId = related.plan_id;
  }
  if (planId) {
    const plan = studio.db.get<{ id: string; trace_id: string | null }>(
      "SELECT id, trace_id FROM asset_plans WHERE project_id = :project AND id = :id", { project: projectId, id: planId });
    if (plan?.trace_id) {
      fields.traceId = plan.trace_id;
      fields.planId = plan.id;
    }
  }
}

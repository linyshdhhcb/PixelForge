import { observe } from "../../observability";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { AssetRunRequest } from "../../generation/asset-harness";
import { executionById } from "../../runtime-settings";
import { parseJson } from "../../util";
import { readJson } from "../../http";
import { jobView } from "../../services";
import type { Studio } from "../../studio";
import type { JobRoute } from "./types";

const RetryBody = z.strictObject({ acknowledgePossibleCharge: z.boolean().default(false) });

export function registerJobRoutes(app: FastifyInstance, studio: Studio): void {
  const job = "/api/v1/projects/:projectId/jobs/:jobId";
  app.get<JobRoute>(job, ({ params: { projectId, jobId } }) => ({
    job: jobView(studio, studio.queue.getForProject(projectId, jobId)),
  }));
  function assertPublicRun(projectId: string, jobId: string, publicProxy: boolean) {
    if (!publicProxy) return;
    const existing = studio.queue.getForProject(projectId, jobId);
    const request = AssetRunRequest.safeParse(parseJson(existing.request_json));
    if (request.success && request.data.executionId) executionById(studio, request.data.executionId, true);
  }
  app.post<JobRoute>(`${job}/cancel`, ({ params: { projectId, jobId }, headers }) => {
    assertPublicRun(projectId, jobId, headers["x-pixelforge-public-proxy"] === "1");
    const result = studio.queue.requestCancel(projectId, jobId);
    observe("job.cancel_requested", { kind: result.kind, state: result.state });
    return { job: jobView(studio, result) };
  });
  app.post<JobRoute>(`${job}/retry`, (req) => {
    const body = readJson(req, RetryBody);
    const { projectId, jobId } = req.params;
    assertPublicRun(projectId, jobId, req.headers["x-pixelforge-public-proxy"] === "1");
    const result = studio.queue.retry(projectId, jobId, body);
    observe("job.retry_requested", { kind: result.kind, state: result.state });
    return { job: jobView(studio, result) };
  });
}

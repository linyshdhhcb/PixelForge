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
    return { job: jobView(studio, studio.queue.requestCancel(projectId, jobId)) };
  });
  app.post<JobRoute>(`${job}/retry`, (req) => {
    const body = readJson(req, RetryBody);
    const { projectId, jobId } = req.params;
    assertPublicRun(projectId, jobId, req.headers["x-pixelforge-public-proxy"] === "1");
    return { job: jobView(studio, studio.queue.retry(projectId, jobId, body)) };
  });
}

import type { FastifyInstance } from "fastify";
import { z } from "zod";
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
  app.post<JobRoute>(`${job}/cancel`, ({ params: { projectId, jobId } }) => ({
    job: jobView(studio, studio.queue.requestCancel(projectId, jobId)),
  }));
  app.post<JobRoute>(`${job}/retry`, (req) => {
    const body = readJson(req, RetryBody);
    return { job: jobView(studio, studio.queue.retry(req.params.projectId, req.params.jobId, body)) };
  });
}

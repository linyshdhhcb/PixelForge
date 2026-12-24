import { observe } from "../../observability";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { AssetRunRequest } from "../../generation/planning/asset-harness";
import { executionById, localSettingsOnly } from "../../runtime-settings";
import { parseJson } from "../../util";
import { readJson } from "../../http";
import { jobView } from "../../services";
import type { Studio } from "../../studio";
import type { JobRoute } from "./types";

const RetryBody = z.strictObject({
  acknowledgePossibleCharge: z.boolean().default(false),
  additionalModelRuns: z.int().min(0).max(24).optional(),
});

export function registerJobRoutes(app: FastifyInstance, studio: Studio): void {
  const job = "/api/v1/projects/:projectId/jobs/:jobId";
  app.get<JobRoute>(job, ({ params: { projectId, jobId } }) => ({
    job: jobView(studio, studio.queue.getForProject(projectId, jobId)),
  }));
  function assertPublicRun(projectId: string, jobId: string, publicProxy: boolean) {
    if (!publicProxy) return;
    const existing = studio.queue.getForProject(projectId, jobId);
    const raw = parseJson<{ type?: string; publicProxy?: boolean }>(existing.request_json);
    if (raw?.type === "asset-tool/1" || raw?.type === "revision-set/1" || raw?.type === "workspace-creation/1" && !raw.publicProxy) localSettingsOnly(true);
    if (raw?.type === "workspace-revision/1") {
      const row = studio.db.get<{ execution_id: string }>("SELECT execution_id FROM workspace_revision_plans WHERE job_id = :id AND project_id = :p",
        { id: jobId, p: projectId });
      if (!row) localSettingsOnly(true);
      else executionById(studio, row.execution_id, true);
    }
    const request = AssetRunRequest.safeParse(raw);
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
    const publicProxy = req.headers["x-pixelforge-public-proxy"] === "1";
    if (body.additionalModelRuns) localSettingsOnly(publicProxy);
    assertPublicRun(projectId, jobId, publicProxy);
    const result = studio.queue.retry(projectId, jobId, body);
    observe("job.retry_requested", { kind: result.kind, state: result.state, modelRuns: body.additionalModelRuns });
    return { job: jobView(studio, result) };
  });
}

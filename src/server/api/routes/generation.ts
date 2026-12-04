import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Id } from "@/contracts/common";
import { PropBrief, PROP_COLORS, PROP_SIZES, PROP_TEMPLATES, PropSubmission } from "@/contracts/static-prop";
import { tx } from "@/i18n/locales";
import { preparePropSpec, requestStaticProp } from "../../generation/static-props";
import { prepareAgentProp, requestAgentProp } from "../../generation/agent-props";
import { HttpError, readJson } from "../../http";
import type { Studio } from "../../studio";
import type { ProjectRoute } from "./types";

function idempotencyKey(value: string | string[] | undefined): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(value)) {
    throw new HttpError(400, "invalid_idempotency_key", tx("Cabeçalho Idempotency-Key ausente ou inválido", "A valid Idempotency-Key header is required"));
  }
  return value;
}

function jobReference(projectId: string, jobId: string, created: boolean) {
  return { jobId, statusUrl: `/api/v1/projects/${projectId}/jobs/${jobId}`, created };
}

const PlanConfirmation = z.strictObject({ planId: Id });

export function registerGenerationRoutes(app: FastifyInstance, studio: Studio): void {
  const base = "/api/v1/projects/:projectId/generation";
  app.post<ProjectRoute>(`${base}/specs`, (req) => ({
    ...preparePropSpec(studio, req.params.projectId, readJson(req, PropBrief)),
    options: { templates: PROP_TEMPLATES, colors: PROP_COLORS, sizes: PROP_SIZES },
  }));
  app.post<ProjectRoute>(`${base}/jobs`, (req, reply) => {
    const { projectId } = req.params;
    const key = idempotencyKey(req.headers["idempotency-key"]);
    const { job, created } = requestStaticProp(studio, projectId, readJson(req, PropSubmission), key);
    const result = jobReference(projectId, job.id, created);
    return reply.code(202).header("location", result.statusUrl).send(result);
  });
  app.post<ProjectRoute>(`${base}/plans`, (req) =>
    prepareAgentProp(studio, req.params.projectId, readJson(req, PropBrief)));
  app.post<ProjectRoute>(`${base}/plan-jobs`, (req, reply) => {
    const { projectId } = req.params;
    const key = idempotencyKey(req.headers["idempotency-key"]);
    const { planId } = readJson(req, PlanConfirmation);
    const { job, created } = requestAgentProp(studio, projectId, planId, key);
    const result = jobReference(projectId, job.id, created);
    return reply.code(202).header("location", result.statusUrl).send(result);
  });
}

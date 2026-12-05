import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Id } from "@/contracts/common";
import { AssetIntent, PlanBrief, PlanSubmission } from "@/contracts/asset-plan";
import { RepairInput } from "@/contracts/library";
import { PropBrief, PROP_COLORS, PROP_SIZES, PROP_TEMPLATES, PropSubmission } from "@/contracts/static-prop";
import { tx } from "@/i18n/locales";
import { preparePropSpec, requestStaticProp } from "../../generation/static-props";
import { prepareAgentProp, requestAgentProp } from "../../generation/agent-props";
import { createAssetPlan, lookupAssetPlan, readProjectWorkspace, readRun, requestPlanRun } from "../../generation/asset-harness";
import { engineCapabilities } from "../../generation/engines";
import { confirmRepair, inspectRun, prepareRepair } from "../../generation/run-quality";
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
const AssetPlanInput = PlanBrief.extend({ intent: AssetIntent.optional() });
const Cursor = z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional();
type PlanRoute = { Params: ProjectRoute["Params"] & { planId: string } };
type RunRoute = { Params: ProjectRoute["Params"] & { jobId: string }; Querystring: { after?: string } };

export function registerGenerationRoutes(app: FastifyInstance, studio: Studio): void {
  const base = "/api/v1/projects/:projectId/generation";
  app.get<ProjectRoute>(`${base}/workspace`, req => readProjectWorkspace(studio.db, req.params.projectId));
  app.get(`${base}/capabilities`, () => ({ engines: engineCapabilities() }));
  app.post<ProjectRoute>(`${base}/asset-plans`, async (req, reply) => {
    const { intent, ...brief } = readJson(req, AssetPlanInput);
    const view = await createAssetPlan(studio, req.params.projectId, brief, intent);
    return reply.code(201).send(view);
  });
  app.get<PlanRoute>(`${base}/asset-plans/:planId`, req => lookupAssetPlan(studio.db, req.params.projectId, req.params.planId));
  app.post<ProjectRoute>(`${base}/asset-runs`, (req, reply) => {
    const { projectId } = req.params;
    const key = idempotencyKey(req.headers["idempotency-key"]);
    const { job, created } = requestPlanRun(studio, projectId, readJson(req, PlanSubmission), key);
    const statusUrl = `/api/v1/projects/${projectId}/generation/asset-runs/${job.id}`;
    return reply.code(202).header("location", statusUrl).send({ jobId: job.id, statusUrl, created });
  });
  app.get<RunRoute>(`${base}/asset-runs/:jobId`, (req) => {
    const cursor = Cursor.safeParse(req.query.after);
    if (!cursor.success) throw new HttpError(400, "invalid_cursor", tx("Cursor inválido", "Invalid event cursor"));
    return readRun(studio, req.params.projectId, req.params.jobId, cursor.data);
  });
  app.get<RunRoute>(`${base}/asset-runs/:jobId/qa`, ({ params }) => inspectRun(studio, params.projectId, params.jobId));
  app.post<RunRoute>(`${base}/asset-runs/:jobId/repair-plan`, req =>
    prepareRepair(studio, req.params.projectId, req.params.jobId, readJson(req, RepairInput)));
  app.post<RunRoute>(`${base}/asset-runs/:jobId/repairs`, async (req, reply) => {
    const { projectId, jobId } = req.params;
    const { job, created } = await confirmRepair(studio, projectId, jobId, readJson(req, RepairInput), idempotencyKey(req.headers["idempotency-key"]));
    const statusUrl = `${base.replace(":projectId", projectId)}/asset-runs/${job.id}`;
    return reply.code(202).header("location", statusUrl).send({ jobId: job.id, statusUrl, created });
  });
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

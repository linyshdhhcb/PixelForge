import { submitPixelAnimation } from "../../project-workspace/pixel-animation";
import { PIXEL_PROJECT_BYTES } from "@/contracts/pixel-project";
import { PixelQuery, PixelWrite, readPixelProject, writePixelProject } from "../../project-workspace/pixel-project";
import { activePreview } from "../../generation/canvas-preview";
import { setRoutes } from "../../project-workspace/sets/routes";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { Id } from "@/contracts/common";
import { BatchConfirmation, BatchSelection, RevisionPlanInput, WorkspaceQuery, WorkspaceRecovery } from "@/contracts/project-workspace";
import { StylePayload } from "@/contracts/style";
import { DeliveryConfirmation, DeliverySelection, previewDelivery, submitDelivery } from "../../export/workspace-delivery";
import { changeBatch, confirmBatch, createBatch, listBatches, readBatch } from "../../generation/execution/workspace-batches";
import {voxelChange,VoxelChange} from "../../project-workspace/voxel-change";
import {requireLocalVoxel} from "../../voxel-access";
import { studioEdit, StudioEdit } from "../../project-workspace/studio-edit";
import { confirmRevision, listRevisionPlans, prepareRevision, manualSource, submitManualRevision } from "../../project-workspace/workspace-revisions";
import { styleImpact, styleVersions } from "../../project-workspace/workspace-style";
import {conversationHistory} from "../../project-workspace/revision-chain";
import { workspaceSummary } from "../../project-workspace/workspace-summary";
import { readAgentReplies } from "../../generation/agent-replies";
import { HttpError, readJson } from "../../http";
import { getProject } from "../../catalog/catalog";
import { measure, observe } from "../../observability";
import { localSettingsOnly } from "../../runtime-settings";
import type { Studio } from "../../studio";
import type { AssetRoute, ProjectRoute } from "./types";
import { snapshotReader } from "../snapshot-reader";

type BatchRoute = { Params: ProjectRoute["Params"] & { batchId: string } };
type RevisionPlanRoute = { Params: AssetRoute["Params"] & { revisionPlanId: string } };

function queryOf<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new HttpError(400, "validation_failed", "Invalid project workspace query.");
  return result.data;
}

const publicTrial = (req: FastifyRequest) => req.headers["x-pixelforge-public-proxy"] === "1";

const RepliesQuery = WorkspaceQuery.extend({
  planningActivityId: z.uuid().optional(), planningPending: z.literal("1").optional(),
});
const StylePageQuery = z.object({ before: z.coerce.number().int().positive().optional() });
const StyleImpactBody = z.strictObject({ from: Id, to: Id.optional(), draft: StylePayload.optional(), planId: Id.optional() });
const HistoryQuery = z.strictObject({revisionId:Id.optional()});
const PlanBody = RevisionPlanInput.extend({ autoGenerate: z.boolean().optional() });
const SourceQuery = z.strictObject({sourceRevisionId:Id});
const ManualRevisionBody = z.strictObject({
  sourceRevisionId: Id, png: z.string().min(16).max(950_000).regex(/^[A-Za-z0-9+/]+={0,2}$/),
});

export function registerWorkspaceRoutes(app: FastifyInstance, studio: Studio) {
  setRoutes(app,studio);
  const project = "/api/v1/projects/:projectId";
  const generation = project + "/generation";
  const batches = generation + "/batches";
  const asset = project + "/assets/:assetId";
  app.get<{Params:ProjectRoute["Params"] & {token:string}}>(generation + "/previews/:token", (req,reply)=>{
    const {projectId,token}=req.params;
    const preview = !publicTrial(req) && /^[a-f0-9]{64}$/.test(token)
      ? activePreview(studio,projectId,(_,id)=>id===token) : undefined;
    if (!preview) throw new HttpError(404,"not_found","Preview unavailable");
    return reply.header("Cache-Control","private, no-store").header("X-Content-Type-Options","nosniff")
      .type("image/png").send(preview.bytes);
  });
  const readSummary = snapshotReader(studio, (projectId: string, query: z.infer<typeof WorkspaceQuery>) =>
    workspaceSummary(studio.db, projectId, query));
  app.get<ProjectRoute>(generation + "/workspace-summary", req => {
    const attributes: Record<string, unknown> = {};
    return measure("workspace.summary", () => {
      const query = queryOf(WorkspaceQuery, req.query);
      const summary = readSummary(req.params.projectId, query);
      attributes.scoped = Boolean(query.batchId || query.runId || query.planId);
      attributes.slots = summary.variants.length;
      const preview = summary.running && !publicTrial(req) && activePreview(studio,req.params.projectId,
        id=>summary.variants.some(v=>v.runId===id.jobId && v.slot.id===id.slotId && v.status==="running"));
      return preview ? {...summary,previewRef:preview.ref} : summary;
    }, "api", attributes);
  });
  app.get<ProjectRoute>(generation + "/workspace-replies", (req, reply) => {
    const selection = queryOf(RepliesQuery, req.query);
    return reply.header("cache-control", "no-store").send(readAgentReplies(studio.db, studio.clock, req.params.projectId, selection));
  });
  app.get<ProjectRoute>(generation + "/plans", ({ params }) => {
    getProject(studio.db, params.projectId);
    return { plans: studio.db.all<{ id: string; createdAt: string; styleRevisionId: string; prompt: string | null }>(`SELECT id, created_at AS createdAt, style_revision_id AS styleRevisionId, prompt
      FROM asset_plans WHERE project_id = :p ORDER BY created_at DESC, rowid DESC LIMIT 30`, { p: params.projectId }) };
  });
  app.get<ProjectRoute>(batches, ({ params }) => ({ batches: listBatches(studio.db, params.projectId) }));
  app.post<ProjectRoute>(batches, (req, reply) => reply.code(201).send(createBatch(studio, req.params.projectId, readJson(req, BatchSelection), publicTrial(req))));
  for (const suffix of ["", "/preview"]) {
    app.get<BatchRoute>(batches + "/:batchId" + suffix, ({ params }) => readBatch(studio.db, params.projectId, params.batchId));
  }
  app.post<BatchRoute>(batches + "/:batchId/confirm", (req, reply) => {
    const { projectId, batchId } = req.params;
    return reply.code(202).send(confirmBatch(studio, projectId, batchId, readJson(req, BatchConfirmation).digest, publicTrial(req)));
  });
  for (const action of ["cancel", "retry"] as const) {
    app.post<BatchRoute>(batches + "/:batchId/" + action, req => {
      const body = readJson(req, WorkspaceRecovery);
      const isPublic = publicTrial(req);
      if (body.additionalModelRuns) localSettingsOnly(isPublic);
      return changeBatch(studio, req.params.projectId, req.params.batchId, action, isPublic,
        body.acknowledgePossibleCharge, body.jobIds, body.additionalModelRuns);
    });
  }

  app.get<ProjectRoute>(project + "/style-revisions", ({ params, query }) => styleVersions(studio.db, params.projectId,
    queryOf(StylePageQuery, query).before));
  app.post<ProjectRoute>(project + "/style-impact", req => styleImpact(studio.db, req.params.projectId,
    readJson(req, StyleImpactBody)));

  app.post<AssetRoute>(asset + "/voxel-edits",async(req,reply)=>{
    requireLocalVoxel(req);
    const result=await voxelChange(studio,req.params.projectId,req.params.assetId,readJson(req,VoxelChange));
    return reply.code("id" in result?201:200).send(result);
  });
  app.post<AssetRoute>(asset + "/studio-edits", async (req,reply)=>{
    localSettingsOnly(publicTrial(req));
    return reply.code(201).send(await studioEdit(studio,req.params.projectId,req.params.assetId,readJson(req,StudioEdit)));
  });
  app.get<AssetRoute>(asset + "/edit-history", ({params,query}) => conversationHistory(studio.db,params.projectId,params.assetId,
    queryOf(HistoryQuery,query).revisionId));
  app.get<AssetRoute>(asset + "/revision-plans", ({ params }) => ({
    plans: listRevisionPlans(studio.db, params.projectId, params.assetId),
  }));
  app.post<AssetRoute>(asset + "/revision-plans", async (req, reply) => {
    const { projectId, assetId } = req.params;
    const { autoGenerate, ...input } = readJson(req, PlanBody);
    const plan = await prepareRevision(studio, projectId, assetId, input, publicTrial(req));
    if (autoGenerate) return reply.code(202).send(confirmRevision(studio, projectId, assetId, plan.id, plan.digest, publicTrial(req)));
    return reply.code(201).send(plan);
  });
  app.post<RevisionPlanRoute>(asset + "/revision-plans/:revisionPlanId/confirm", (req, reply) => {
    const { projectId, assetId, revisionPlanId } = req.params;
    return reply.code(202).send(confirmRevision(studio, projectId, assetId, revisionPlanId, readJson(req, BatchConfirmation).digest, publicTrial(req)));
  });
  app.get<AssetRoute>(asset + "/pixel-project", (req, reply) => {
    localSettingsOnly(publicTrial(req));
    const { projectId, assetId } = req.params;
    const result = readPixelProject(studio, projectId, assetId, queryOf(PixelQuery, req.query));
    observe("pixelProject.read", { projectId, assetId, version: result.version });
    return reply.header("cache-control", "private, no-store").send(result);
  });
  app.post<AssetRoute>(asset + "/pixel-project", { bodyLimit: PIXEL_PROJECT_BYTES }, (req, reply) => {
    localSettingsOnly(publicTrial(req));
    const { projectId, assetId } = req.params;
    const input = readJson(req, PixelWrite);
    const result = writePixelProject(studio, projectId, assetId, input);
    observe("pixelProject.saved", { projectId, assetId, version: result.version, size: input.document.length });
    return reply.header("cache-control", "no-store").send(result);
  });
  app.post<AssetRoute>(asset + "/pixel-candidates", { bodyLimit: PIXEL_PROJECT_BYTES }, async (req, reply) => {
    localSettingsOnly(publicTrial(req));
    const { projectId, assetId } = req.params;
    const result = await submitPixelAnimation(studio, projectId, assetId, readJson(req, PixelWrite));
    return reply.code(201).send(result);
  });
  app.get<AssetRoute>(asset + "/revision-imports",req=>{
    localSettingsOnly(publicTrial(req));
    const {sourceRevisionId}=queryOf(SourceQuery,req.query);
    const {colors,binary,frame}=manualSource(studio,req.params.projectId,req.params.assetId,sourceRevisionId);
    return {colors,binary,sha256:frame.sha256};
  });
  app.post<AssetRoute>(asset + "/revision-imports", async (req, reply) => {
    localSettingsOnly(publicTrial(req));
    const { sourceRevisionId, png } = readJson(req, ManualRevisionBody);
    return reply.code(201).send(await submitManualRevision(studio, req.params.projectId, req.params.assetId, sourceRevisionId, png));
  });
  app.post<ProjectRoute>(project + "/exports/preview", async req => {
    const plan = await previewDelivery(studio, req.params.projectId, readJson(req, DeliverySelection));
    observe("export.preflight", { projectId: req.params.projectId, exportProfile: "portable-v1",
      slots: plan.revisionIds.length, blocked: plan.problems.length, group: plan.partitions.length });
    return plan;
  });
  app.post<ProjectRoute>(project + "/exports/confirm", async (req, reply) => {
    return reply.code(202).send(await submitDelivery(studio, req.params.projectId, readJson(req, DeliveryConfirmation)));
  });
}

import {characterArchive} from "../../catalog/character-archive";
import {characterCards} from "../../catalog/character-cards";
import { getRevision } from "../../catalog/catalog";
import {ToolInput,Confirmation,SaveRequest,toolPlan,queueTool,saveTool,toolSources} from "../../generation/execution/tool-plan";
import {localSettingsOnly as assertLocalTools} from "../../runtime-settings";
import {listAssets} from "../../catalog/assets";
import {compileMotion,type ApprovedMotion} from "@/domain/production/motion-set";
import {PlanDirection,type AssetSpec} from "@/contracts/asset-plan";
import type {RasterIR} from "@/contracts/asset-ir";
import { measure, observe } from "../../observability";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireLocalVoxel, voxelAvailable } from "../../voxel-access";
import { AssetPlanInput, PlanSubmission } from "@/contracts/asset-plan";
import { RepairInput } from "@/contracts/library";
import { tx } from "@/i18n/locales";
import { legacyGenerationDisabled } from "../../generation/execution/generation-job-handler";
import { runWorkflow, createAssetPlan, lookupAssetPlan, readProjectWorkspace, readRun, requestPlanRun } from "../../generation/planning/asset-harness";
import { engineCapabilities } from "../../generation/engines/registry";
import { checkAseprite } from "../../generation/engines/aseprite/runtime";
import { confirmRepair, inspectRun, prepareRepair } from "../../generation/execution/run-quality";
import { createBatch } from "../../generation/execution/workspace-batches";
import { HttpError, readJson } from "../../http";
import type { Studio } from "../../studio";
import type { ProjectRoute } from "./types";

function idempotencyKey(value: string | string[] | undefined): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(value)) {
    throw new HttpError(400, "invalid_idempotency_key", tx("Cabeçalho Idempotency-Key ausente ou inválido", "A valid Idempotency-Key header is required"));
  }
  return value;
}


const PlanningActivity = z.uuid();
const Cursor = z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional();
type PlanRoute = { Params: ProjectRoute["Params"] & { planId: string } };
type RunRoute = { Params: ProjectRoute["Params"] & { jobId: string }; Querystring: { after?: string } };

export function registerGenerationRoutes(app: FastifyInstance, studio: Studio): void {
  app.get("/api/v1/generation/pixel-engines", async req => {
    const local = req.headers["x-pixelforge-public-proxy"] !== "1";
    return { aseprite: local ? await checkAseprite(studio.config.paths.staging) : { available: false, reason: "local_workspace_required" } };
  });
  const base = "/api/v1/projects/:projectId/generation";
  app.get<ProjectRoute>(`${base}/tool-sources`,req=>{
    assertLocalTools(req.headers["x-pixelforge-public-proxy"]==="1");
    return toolSources(studio,req.params.projectId);
  });
  app.post<ProjectRoute>(`${base}/tool-plans`,req=>{
    assertLocalTools(req.headers["x-pixelforge-public-proxy"]==="1");
    return toolPlan(studio,req.params.projectId,readJson(req,ToolInput));
  });
  app.post<ProjectRoute>(`${base}/tool-runs`,req=>{
    assertLocalTools(req.headers["x-pixelforge-public-proxy"]==="1");
    return queueTool(studio,req.params.projectId,readJson(req,Confirmation),idempotencyKey(req.headers["idempotency-key"]));
  });
  app.post<ProjectRoute>(`${base}/tool-save`,req=>{
    assertLocalTools(req.headers["x-pixelforge-public-proxy"]==="1");
    return saveTool(studio,req.params.projectId,readJson(req,SaveRequest));
  });
  app.get<{ Params: ProjectRoute["Params"] & { revisionId: string } }>(`${base}/reviews/:revisionId/comparison.png`, (req,reply) => {
    const revision = getRevision(studio.db, req.params.projectId, req.params.revisionId);
    const audit = (revision.technicalReport as { recipe?: { visualAudit?: {
      version?: string; status?: string; comparison?: string; adopted?: string;
    } } })?.recipe?.visualAudit;
    if (audit?.version !== "visual/1" || audit.status !== "applied" || !audit.comparison ||
        !revision.files.some(file => file.fileKey === "prop" && file.sha256 === audit.adopted)) {
      throw new HttpError(404, "not_found", "No approved comparison for this revision.");
    }
    return reply.header("Cache-Control", "private, no-store").type("image/png").send(Buffer.from(audit.comparison,"base64"));
  });
  app.get<{Params:{projectId:string;revisionId:string}}>(`${base}/motion-sets/:revisionId/layers`,async(req,reply)=>{
    const {projectId,revisionId}=req.params;
    const bytes=await measure("character.layers_download",()=>characterArchive(studio,projectId,revisionId),"api",{projectId,revisionId});
    return reply.header("content-disposition",'attachment; filename="character-layers.zip"').type("application/zip").send(bytes);
  });
  app.get<ProjectRoute>(`${base}/motion-sets`,async req=>{
    const {projectId}=req.params;
    const clips: ApprovedMotion[]=[];
    const seen=new Set<string>();
    for(const asset of listAssets(studio.db,projectId)){
      if(!asset.approvedRevisionId)continue;
      const rev=getRevision(studio.db,projectId,asset.approvedRevisionId);
      const report=rev.technicalReport as {spec?:AssetSpec;raster?:RasterIR}|null;
      const spec=report?.spec,raster=report?.raster;
      if(rev.status!=="approved"||spec?.profile!=="character"||raster?.version!=="raster/1")continue;
      const file=rev.files.find(f=>f.fileKey==="prop"&&f.mime==="image/png"&&f.sha256===raster.sha256);
      const direction=PlanDirection.safeParse(spec.variant.direction);
      if(!file||!direction.success)continue;
      const action=spec.variant.action??spec.variant.key;
      const identity=[spec.character?.namespace??spec.key,spec.character?.costume].filter(Boolean).join(" · ");
      const key=JSON.stringify([identity,action,direction.data]);
      if(seen.has(key))continue;
      try{
        const clip=compileMotion([{action,direction:direction.data,raster}]).clips[0]!;
        clips.push({identity,revisionId:rev.id,displayName:spec.name,fileId:file.id,clip});
        seen.add(key);
      }catch{continue}
    }
    const characters=await characterCards(studio,projectId,clips);
    observe("character.library_read",{affected:characters.length});
    return {clips,characters};
  });
  app.get<ProjectRoute>(`${base}/workspace`, req => readProjectWorkspace(studio.db, req.params.projectId));
  // The home composer needs a local capability before a project ID exists.
  app.get("/api/v1/generation/capabilities", (req, reply) => {
    reply.header("cache-control", "private, no-store");
    return { voxel: voxelAvailable(req) };
  });
  app.get(`${base}/capabilities`, async req => ({
    engines: engineCapabilities("agent", req.headers["x-pixelforge-public-proxy"] !== "1" && (await checkAseprite(studio.config.paths.staging)).available,
      undefined, voxelAvailable(req)),
  }));
  app.post<ProjectRoute>(`${base}/asset-plans`, async (req, reply) => {
    const { intent, ...brief } = readJson(req, AssetPlanInput);
    if (brief.voxel) requireLocalVoxel(req);
    const projectId = req.params.projectId;
    const publicProxy = req.headers["x-pixelforge-public-proxy"] === "1";
    const activity = PlanningActivity.safeParse(req.headers["x-pixelforge-planning-activity"]).data;
    const view = await createAssetPlan(studio, projectId, brief, intent, publicProxy, activity);
    if (view.plan.projectScope && !publicProxy) {
      const slotIds = view.plan.slots.filter(slot => slot.requirement === "required" && slot.engine && !slot.blockedBy.length).map(slot => slot.id);
      if (slotIds.length) {
        const batch = await measure("batch.preview", () => createBatch(studio, projectId, {
          entireProject: true, selections: [{ planId: view.planId, digest: view.plan.digest, slotIds }],
        }, publicProxy), "api", { slots: slotIds.length });
        return reply.code(201).send({ ...view, draftBatchId: batch.id });
      }
    }
    return reply.code(201).send(view);
  });
  app.get<PlanRoute>(`${base}/asset-plans/:planId`, req => lookupAssetPlan(studio.db, req.params.projectId, req.params.planId));
  app.post<ProjectRoute>(`${base}/workflow-runs`, (req) => runWorkflow(studio,req.params.projectId,
    readJson(req,z.strictObject({planId:z.string().max(128),digest:z.string().length(64),root:z.string().max(128),extra:z.array(z.string().max(128)).max(24)})),
    req.headers["x-pixelforge-public-proxy"]==="1"));

  app.post<ProjectRoute>(`${base}/asset-runs`, (req, reply) => {
    const { projectId } = req.params;
    const key = idempotencyKey(req.headers["idempotency-key"]);
    const { job, created } = requestPlanRun(studio, projectId, readJson(req, PlanSubmission), key, req.headers["x-pixelforge-public-proxy"] === "1");
    const statusUrl = `/api/v1/projects/${projectId}/generation/asset-runs/${job.id}`;
    return reply.code(202).header("location", statusUrl).send({ jobId: job.id, statusUrl, created });
  });
  app.get<RunRoute>(`${base}/asset-runs/:jobId`, (req) => {
    const cursor = Cursor.safeParse(req.query.after);
    if (!cursor.success) throw new HttpError(400, "invalid_cursor", tx("Cursor inválido", "Invalid event cursor"));
    return readRun(studio, req.params.projectId, req.params.jobId, cursor.data);
  });
  app.get<RunRoute>(`${base}/asset-runs/:jobId/qa`, ({ params }) => {
    const attributes: Record<string, unknown> = {};
    return measure("qa.inspect", async () => {
      const report = await inspectRun(studio, params.projectId, params.jobId);
      attributes.findings = report.findings.length;
      attributes.slots = report.slots.length;
      return report;
    }, "api", attributes);
  });
  app.post<RunRoute>(`${base}/asset-runs/:jobId/repair-plan`, req =>
    measure("qa.repair_scope", () => prepareRepair(studio, req.params.projectId, req.params.jobId, readJson(req, RepairInput))));
  app.post<RunRoute>(`${base}/asset-runs/:jobId/repairs`, async (req, reply) => {
    const { projectId, jobId } = req.params;
    const { job, created } = await confirmRepair(studio, projectId, jobId, readJson(req, RepairInput), idempotencyKey(req.headers["idempotency-key"]), req.headers["x-pixelforge-public-proxy"] === "1");
    observe("qa.repair_queued", { created });
    const statusUrl = `${base.replace(":projectId", projectId)}/asset-runs/${job.id}`;
    return reply.code(202).header("location", statusUrl).send({ jobId: job.id, statusUrl, created });
  });
  for (const path of ["specs", "jobs", "plans", "plan-jobs"]) app.post<ProjectRoute>(`${base}/${path}`, legacyGenerationDisabled);
}

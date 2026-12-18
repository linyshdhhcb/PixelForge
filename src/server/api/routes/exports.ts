import {SceneCommit,ScenePrepare,target} from "@/contracts/godot-scene";
import {localSettingsOnly} from "../../runtime-settings";
import {prepareScene,confirmScene} from "../../export/targets/scene/prepare";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { FastifyInstance } from "fastify";
import { tx } from "@/i18n/locales";
import { DomainFailure } from "../../errors";
import { addObservationFields, observe } from "../../observability";
import { CreateExportInput, exportFilePath, getExport, listExports, requestExport } from "../../export/exports";
import type { Studio } from "../../studio";
import { readJson } from "../../http";
import type { ExportRoute, ProjectRoute } from "./types";

async function hasPackage(path: string, expectedBytes: number | null) {
  const file = await stat(path).catch(() => null);
  return Boolean(file?.isFile() && file.size === expectedBytes);
}

export function registerExportRoutes(app: FastifyInstance, studio: Studio): void {
  const project = "/api/v1/projects/:projectId";
  const exportItem = `${project}/exports/:exportId`;
  app.post<ProjectRoute>(`${project}/exports/scene-preview`,async req=>{
    localSettingsOnly(req.headers["x-pixelforge-public-proxy"]==="1");
    const result=await prepareScene(studio,req.params.projectId,readJson(req,ScenePrepare));
    observe("scene.prepared",{projectId:req.params.projectId,slots:result.prepared.revisionIds.length});
    return result.prepared;
  });
  app.post<ProjectRoute>(`${project}/exports/scene`,async (req,reply)=>{
    localSettingsOnly(req.headers["x-pixelforge-public-proxy"]==="1");
    const scene=readJson(req,SceneCommit),p=req.params.projectId;
    const {prepared}=await confirmScene(studio,p,scene);
    const key=req.headers["idempotency-key"];
    const result=requestExport(studio,p,{profile:target,scene,revisionIds:prepared.revisionIds},typeof key==="string"?key:undefined);
    observe("export.confirmed",{projectId:p,exportId:result.export.id,slots:prepared.revisionIds.length});
    return reply.code(202).send(result);
  });
  app.get<ProjectRoute>(`${project}/exports`, ({ params }) => ({
    exports: listExports(studio.db, params.projectId),
  }));
  app.post<ProjectRoute>(`${project}/exports`, (req, reply) => {
    const body = readJson(req, CreateExportInput);
    const key = req.headers["idempotency-key"];
    const result = requestExport(
      studio,
      req.params.projectId,
      body,
      typeof key === "string" ? key.trim() || undefined : undefined,
    );
    return reply.code(202)
      .header("location", `/api/v1/projects/${req.params.projectId}/exports/${result.export.id}`)
      .send(result);
  });
  app.get<ExportRoute>(exportItem, async ({ params: { projectId, exportId } }) => {
    const view = getExport(studio.db, projectId, exportId);
    const downloadAvailable = view.state === "ready" && await hasPackage(exportFilePath(studio.config.paths.exports, view), view.bytes);
    return { export: { ...view, downloadAvailable } };
  });
  app.get<ExportRoute>(`${exportItem}/download`, async ({ params: { projectId, exportId } }, reply) => {
    const view = getExport(studio.db, projectId, exportId);
    if (view.state !== "ready") {
      throw new DomainFailure("not_found", tx("Pacote ainda não está pronto", "Package is not ready yet"));
    }
    const path = exportFilePath(studio.config.paths.exports, view);
    if (!await hasPackage(path, view.bytes)) throw new DomainFailure("not_found", "The package is no longer available in storage.");
    const job = view.jobId ? studio.queue.getForProject(projectId, view.jobId) : undefined;
    if (job?.trace_id) addObservationFields({ jobId: job.id, traceId: job.trace_id });
    observe("export.download", { exportId, format: "zip", sha256: view.zipSha256, outputBytes: view.bytes, outcome: "ok" });
    return reply.headers({
      "content-type": "application/zip",
      "content-length": String(view.bytes),
      "content-disposition": `attachment; filename="${view.fileName}"`,
      etag: `"${view.zipSha256}"`,
      "x-content-type-options": "nosniff",
    }).send(createReadStream(path));
  });
}

import {sceneSnapshot} from "../scene/snapshot";
import {SceneRequest} from "@/contracts/scene-preview";
import {measure} from "../../observability";
import {HttpError} from "../../http";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { SetInput, ApplySet } from "@/contracts/revision-sets";
import type { ProjectRoute } from "../../api/routes/types";
import { localSettingsOnly } from "../../runtime-settings";
import type { Studio } from "../../studio";
import { readJson } from "../../http";
import { activate, submit, status, row } from "./store";
import { previews } from "./preview";
import { downloadSet } from "../../release/set-package";
type Target = { Params: ProjectRoute["Params"] & { id: string } };
export function setRoutes(app: FastifyInstance, studio: Studio) {
  const url = "/api/v1/projects/:projectId/revision-sets";
  const local = (req: FastifyRequest) => localSettingsOnly(req.headers["x-pixelforge-public-proxy"] === "1");
  app.get<ProjectRoute>("/api/v1/projects/:projectId/scene", async req=>{
    local(req);
    const parsed=SceneRequest.safeParse(req.query);
    if(!parsed.success)throw new HttpError(400,"validation_failed","Invalid scene query.");
    return measure("scene.read",async()=>({enabled:process.env.PIXELFORGE_SCENE_PREVIEW==="1",snapshot:await sceneSnapshot(studio,req.params.projectId,parsed.data)}),"api",{projectId:req.params.projectId});
  });
  app.get<ProjectRoute>(url, (req) => {
    local(req);
    return status(studio, req.params.projectId);
  });
  app.get<Target>(url + "/:id", (req) => {
    local(req);
    return status(studio, req.params.projectId, req.params.id);
  });
  app.post<ProjectRoute>(url, (req, reply) => {
    local(req);
    return reply.code(202).send(submit(studio, req.params.projectId, readJson(req, SetInput)));
  });
  app.post<ProjectRoute>(url + "/apply", (req) => {
    local(req);
    return activate(studio, req.params.projectId, readJson(req, ApplySet));
  });
  app.post<Target>(url + "/:id/resume", (req) => {
    local(req);
    const { projectId: p, id } = req.params;
    const r = row(studio.db, p, id);
    studio.queue.retry(p, r.job_id, { resumeCancelled: true });
    return status(studio, p, id);
  });
  app.get<Target>(url + "/:id/preview", (req) => {
    local(req);
    return previews(studio, req.params.projectId, req.params.id);
  });
  app.get<Target>(url + "/:id/download", async (req, reply) => {
    local(req);
    const { projectId: p, id } = req.params;
    const bytes = await downloadSet(studio, p, id);
    return reply
      .type("application/zip")
      .header("content-disposition", 'attachment; filename="pixelforge-' + id + '.zip"')
      .send(Buffer.from(bytes));
  });
}

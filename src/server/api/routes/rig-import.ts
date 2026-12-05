import type { FastifyInstance } from "fastify";
import { RigBakeInput, RigSourceInput, MAX_RIG_SOURCE_BYTES } from "@/contracts/rig-import";
import { HttpError, readJson } from "../../http";
import { addRigSource, listRigSources, readRigSource, scheduleRigBake } from "../../rig-import/service";
import type { Studio } from "../../studio";
import type { ProjectRoute } from "./types";

export function registerRigImportRoutes(app: FastifyInstance, studio: Studio) {
  app.register(async routes => {
    routes.addContentTypeParser("application/octet-stream", { parseAs: "buffer" }, (_request, bytes, done) => done(null, bytes));
    const project = "/api/v1/projects/:projectId";
    const list = `${project}/rig-sources`;
    routes.get<ProjectRoute>(list, ({ params }) => ({ sources: listRigSources(studio, params.projectId) }));
    routes.get<{ Params: ProjectRoute["Params"] & { sourceId: string } }>(`${list}/:sourceId`, ({ params }) => ({
      source: readRigSource(studio, params.projectId, params.sourceId),
    }));
    routes.post<ProjectRoute>(list, { bodyLimit: MAX_RIG_SOURCE_BYTES }, async (request, reply) => {
      const input = RigSourceInput.safeParse(request.query);
      if (!input.success) throw new HttpError(400, "invalid_rig_source", "Specify a valid model filename and license");
      if (!Buffer.isBuffer(request.body)) throw new HttpError(415, "invalid_rig_content_type", "Send model bytes as application/octet-stream");
      const result = await addRigSource(studio, request.params.projectId, input.data, request.body);
      return reply.code(result.created ? 201 : 200).send(result);
    });
    routes.post<ProjectRoute>(`${project}/rig-bakes`, (request, reply) => {
      const key = request.headers["idempotency-key"];
      if (key !== undefined && (typeof key !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(key))) {
        throw new HttpError(400, "invalid_idempotency_key", "Invalid idempotency key");
      }
      const result = scheduleRigBake(studio, request.params.projectId, readJson(request, RigBakeInput), key);
      return reply.code(202).header("location", result.statusUrl).send(result);
    });
  });
}

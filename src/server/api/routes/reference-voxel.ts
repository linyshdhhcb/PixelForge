import type { FastifyInstance } from "fastify";
import { ReferenceVoxel } from "@/contracts/reference-voxel";
import { HttpError, readJson } from "../../http";
import { measure } from "../../observability";
import { candidateView, referenceVoxel } from "../../project-workspace/reference-voxel";
import type { Studio } from "../../studio";
import { requireLocalVoxel } from "../../voxel-access";
import type { AssetRoute } from "./types";

export function registerReferenceVoxel(app: FastifyInstance, studio: Studio) {
  const path = "/api/v1/projects/:projectId/assets/:assetId/reference-voxel";
  app.post<AssetRoute>(path, req => measure("reference.voxel", () => {
    requireLocalVoxel(req);
    return referenceVoxel(studio, req.params.projectId, req.params.assetId, readJson(req, ReferenceVoxel));
  }, "api"));

  app.get<{ Params: AssetRoute["Params"] & { id: string; kind: string } }>(path + "/:id/:kind", async (req, reply) => {
    requireLocalVoxel(req);
    const { projectId, assetId, id, kind } = req.params;
    if (kind !== "glb" && kind !== "atlas") throw new HttpError(404, "not_found", "Preview unavailable.");
    const data = await measure("reference.voxelPreview",
      () => candidateView(studio, projectId, assetId, id, kind), "api");
    return reply.headers({
      "content-type": kind === "glb" ? "model/gltf-binary" : "image/png",
      "content-length": data.byteLength, "cache-control": "private, no-store",
      "content-security-policy": "default-src 'none'", "x-content-type-options": "nosniff",
    }).send(Buffer.from(data.buffer, data.byteOffset, data.byteLength));
  });
}

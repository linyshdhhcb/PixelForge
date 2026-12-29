import type { FastifyInstance } from "fastify";
import { ReferenceDerivation } from "@/contracts/reference-derivation";
import { readJson } from "../../http";
import { measure } from "../../observability";
import { referenceDerivation } from "../../project-workspace/reference-derivation";
import { localSettingsOnly } from "../../runtime-settings";
import type { Studio } from "../../studio";
import type { AssetRoute } from "./types";

export function registerReferenceDerivation(app: FastifyInstance, studio: Studio) {
  const asset = "/api/v1/projects/:projectId/assets/:assetId";
  app.post<AssetRoute>(asset + "/reference-derivation", req => measure("reference.derive", () => {
    localSettingsOnly(req.headers["x-pixelforge-public-proxy"] === "1");
    return referenceDerivation(studio, req.params.projectId, req.params.assetId, readJson(req, ReferenceDerivation));
  }, "api"));
}

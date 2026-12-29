import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { PlanBrief } from "@/contracts/asset-plan";
import { enqueueCreation } from "../../generation/planning/creation-job";
import { ArtReviewInput, MAX_RELEASE_REQUEST_BYTES, ProjectLaunchBrief, ReleaseInventoryInput } from "@/contracts/release";
import { lookupAssetPlan } from "../../generation/planning/asset-harness";
import { requireLocalVoxel } from "../../voxel-access";
import { recognizeReleaseInventory } from "../../release/release-intake";
import { exportReleaseGroup, proposeReleaseInventory, readArtReview, releaseManifest, releaseOverview, retryReleasePlanning, saveArtReview, saveReleaseInventory, startReleaseProduction } from "../../release/release-service";
import { HttpError, readJson } from "../../http";
import { executionById, localSettingsOnly } from "../../runtime-settings";
import { observe } from "../../observability";
import type { Studio } from "../../studio";
import type { ProjectRoute } from "./types";

const groupNumber = z.coerce.number().int().min(1).max(3000);
type GroupRoute = { Params: ProjectRoute["Params"] & { group: string } };
type ArtRoute = { Params: ProjectRoute["Params"] & { revisionId: string } };
function number(value: unknown) {
  const result = groupNumber.safeParse(value);
  if (!result.success) throw new HttpError(400, "validation_failed", "Invalid release group.");
  return result.data;
}
function local(req: FastifyRequest) { localSettingsOnly(req.headers["x-pixelforge-public-proxy"] === "1"); }

const ReleaseBriefBody = ProjectLaunchBrief.extend({
  requestedForm: z.enum(["still","clip"]).optional(), autoGenerate: z.boolean().default(false), targetKey: z.string().min(1).optional(),
});

export function registerReleaseRoutes(app: FastifyInstance, studio: Studio) {
  const release = "/api/v1/projects/:projectId/release";
  app.get<ProjectRoute>(release, req => {
    local(req);
    const group = (req.query as { group?: string }).group;
    return releaseOverview(studio, req.params.projectId, group === undefined ? undefined : number(group));
  });
  app.post<ProjectRoute>(release + "/outline", req => {
    local(req);
    return proposeReleaseInventory(studio, req.params.projectId, readJson(req, ReleaseInventoryInput));
  });
  app.post<ProjectRoute>(release + "/inventory", { bodyLimit: MAX_RELEASE_REQUEST_BYTES }, (req, reply) => {
    local(req);
    return reply.code(201).send(saveReleaseInventory(studio, req.params.projectId, readJson(req, ReleaseInventoryInput)));
  });
  app.post<ProjectRoute>(release + "/intake", { bodyLimit: MAX_RELEASE_REQUEST_BYTES }, (req, reply) => {
    const { autoGenerate, targetKey, requestedForm, ...brief } = readJson(req, ReleaseBriefBody);
    if (requestedForm && (!autoGenerate || brief.voxel || targetKey || brief.characterPreset ||
        brief.previousPlanId || brief.productionMode === "image" || recognizeReleaseInventory(brief))) {
      throw new HttpError(400, "validation_failed", "A single new 2D output is required.");
    }
    if (brief.voxel) {
      requireLocalVoxel(req);
      if (brief.characterPreset || brief.productionMode === "image" || recognizeReleaseInventory(brief)) {
        throw new HttpError(400, "validation_failed", "Choose one static voxel asset without a character preset or inventory.");
      }
    }
    const inventory = brief.voxel || targetKey ? null : recognizeReleaseInventory(brief);
    if (!inventory) {
      if (!autoGenerate) return { autoProduction: false };
      const key = z.uuid().safeParse(req.headers["idempotency-key"]);
      if (!key.success) throw new HttpError(400, "invalid_idempotency_key", "The submission key must be a UUID.");
      const creationId = enqueueCreation(studio, req.params.projectId, PlanBrief.parse(brief), key.data,
        req.headers["x-pixelforge-public-proxy"] === "1", targetKey, requestedForm);
      return reply.code(202).send({ creationId });
    }
    local(req);
    const { projectId } = req.params;
    if (!brief.productionMode && brief.previousPlanId) {
      const previous = lookupAssetPlan(studio.db, projectId, brief.previousPlanId);
      if (previous.executionId) inventory.productionMode = executionById(studio, previous.executionId).production;
    }
    saveReleaseInventory(studio, projectId, inventory);
    observe("release.home_submitted", { slots: inventory.expectedCount, outcome: "ok" });
    return reply.code(202).send({ autoProduction: true });
  });
  app.post<ProjectRoute>(release + "/start", (req, reply) => {
    local(req);
    return reply.code(202).send(startReleaseProduction(studio, req.params.projectId));
  });
  app.post<GroupRoute>(release + "/groups/:group/retry-planning", (req, reply) => {
    local(req);
    return reply.code(202).send(retryReleasePlanning(studio, req.params.projectId, number(req.params.group)));
  });
  app.post<GroupRoute>(release + "/groups/:group/export", async (req, reply) => {
    local(req);
    return reply.code(202).send(await exportReleaseGroup(studio, req.params.projectId, number(req.params.group)));
  });
  app.get<ProjectRoute>(release + "/manifest", (req, reply) => {
    local(req);
    return reply.header("content-disposition", "attachment; filename=pixelforge-release.json").send(releaseManifest(studio, req.params.projectId));
  });
  const review = release + "/reviews/:revisionId";
  app.get<ArtRoute>(review, req => {
    local(req);
    const { projectId, revisionId } = req.params;
    return { review: readArtReview(studio, projectId, revisionId) };
  });
  app.post<ArtRoute>(review, req => {
    local(req);
    const { projectId, revisionId } = req.params;
    return { review: saveArtReview(studio, projectId, revisionId, readJson(req, ArtReviewInput)) };
  });
}

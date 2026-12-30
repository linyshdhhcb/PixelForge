import {characterBudget} from "@/contracts/character-presets";
import type { FastifyInstance } from "fastify";
import { removeProject } from "../../catalog/project-removal";
import { renameProject, setProjectPixelEngine, setStyleLocks } from "../../catalog/projects";
import { DomainFailure } from "../../errors";
import { addObservationFields, measure, observe } from "../../observability";
import { z } from "zod";
import { Id } from "@/contracts";
import { StyleLocks } from "@/contracts/style";
import { enqueueCreation } from "../../generation/planning/creation-job";
import { PlanBrief, PixelEnginePreference } from "@/contracts/asset-plan";
import { MAX_RELEASE_REQUEST_BYTES, ProjectLaunchBrief } from "@/contracts/release";
import { canonicalDigest } from "@/domain/canonical-json";
import {
  createProject, getProject, getStyleRevision, listProjects, publishStyleRevision,
} from "../../catalog/catalog";
import { HttpError, readJson } from "../../http";
import { requireLocalVoxel } from "../../voxel-access";
import { recognizeReleaseInventory } from "../../release/release-intake";
import { saveReleaseInventory } from "../../release/release-service";
import {ReferenceInput, changeReference} from "../../project-workspace/style-references";
import { styleReferences } from "../../project-workspace/workspace-style";
import { localSettingsOnly } from "../../runtime-settings";
import type { Studio } from "../../studio";
import type { ProjectRoute } from "./types";
import { snapshotReader } from "../snapshot-reader";

const ProjectBody = z.strictObject({ name: z.string().trim().min(1).max(120) });
const ProjectCreateBody = ProjectBody.extend({ pixelEnginePreference: PixelEnginePreference.default("auto") });
const ProjectLaunchBody = ProjectCreateBody.extend({ brief: ProjectLaunchBrief, autoGenerate: z.boolean().default(false), planFirst:z.boolean().optional() });
const ProjectEngineBody = z.strictObject({ preference: PixelEnginePreference, expectedPreference: PixelEnginePreference });
const SubmissionKey = z.uuid();
const StyleBody = z.strictObject({ payload: z.unknown(), expectedActiveStyleRevisionId: Id.nullable() });

const StyleLocksBody = z.strictObject({ expectedActiveStyleRevisionId: Id, locks: StyleLocks });

export function registerProjectRoutes(app: FastifyInstance, studio: Studio): void {
  const projects = snapshotReader(studio, () => listProjects(studio.db));
  app.get("/api/v1/projects", req => ({ projects: projects(), canManage: req.headers["x-pixelforge-public-proxy"] !== "1" }));
  app.post("/api/v1/projects", (req, reply) => {
    const input = readJson(req, ProjectCreateBody);
    if (input.pixelEnginePreference === "aseprite") localSettingsOnly(req.headers["x-pixelforge-public-proxy"] === "1");
    const project = createProject(studio.db, studio.clock, input);
    addObservationFields({ projectId: project.id });
    return reply.code(201).send({ project });
  });
  // A reload may follow a committed launch whose HTTP response never arrived.
  // Resolve the original receipt without scheduling work or returning the brief.
  app.get("/api/v1/projects/launch-receipt", (req, reply) => {
    reply.header("cache-control", "no-store");
    localSettingsOnly(req.headers["x-pixelforge-public-proxy"] === "1");
    const key = SubmissionKey.safeParse(req.headers["idempotency-key"]).data;
    if (!key) throw new HttpError(400, "invalid_idempotency_key", "Expected a submission UUID.");
    const row = studio.db.get<{ projectId: string; creationId: string | null; inventory: number }>(
      `SELECT s.project_id AS projectId, j.id AS creationId,
        EXISTS(SELECT 1 FROM release_inventories i WHERE i.project_id=s.project_id) AS inventory
       FROM project_release_submissions s
       LEFT JOIN jobs j ON j.project_id=s.project_id AND j.idempotency_key='creation:' || s.id
       WHERE s.id=:key`, { key });
    if (!row) throw new HttpError(404, "not_found", "Submission not found.");
    addObservationFields({ projectId: row.projectId, ...(row.creationId && { jobId: row.creationId }) });
    observe("project.receipt", { outcome: "ok" });
    return { projectId: row.projectId, ...(row.creationId ? { creationId: row.creationId } :
      row.inventory ? { autoProduction: true } : {}) };
  });
  app.post("/api/v1/projects/launch", { bodyLimit: MAX_RELEASE_REQUEST_BYTES }, (req, reply) => {
    const { name, brief, pixelEnginePreference, autoGenerate, planFirst } = readJson(req, ProjectLaunchBody);
    if(brief.characterPreset && (!autoGenerate||planFirst||brief.previousPlanId||brief.prompt.length>300||
       pixelEnginePreference!=="pixelbolt"||brief.productionMode==="image"))
      throw new HttpError(400,"validation_failed","Expected an automatic PixelBolt character request.");
    if (brief.voxel) {
      requireLocalVoxel(req);
      if (brief.characterPreset || brief.productionMode === "image" || recognizeReleaseInventory(brief)) {
        throw new HttpError(400, "validation_failed", "Choose one static voxel asset without a character preset or inventory.");
      }
    }
    const inventory = brief.voxel || brief.characterPreset ? undefined : recognizeReleaseInventory(brief);
    if (inventory && planFirst) {
      observe("plan.inventory_rejected", { reason: "release_inventory", outcome: "blocked", listed: inventory.expectedCount });
      throw new HttpError(400, "validation_failed", "Inventory submissions require automatic processing",
        { reason: "inventory_plan_first" });
    }
    if (inventory || pixelEnginePreference === "aseprite") localSettingsOnly(req.headers["x-pixelforge-public-proxy"] === "1");
    const submittedKey = req.headers["idempotency-key"];
    const key = inventory || autoGenerate || planFirst ? SubmissionKey.safeParse(submittedKey).data : undefined;
    if ((autoGenerate || ((inventory || planFirst) && submittedKey !== undefined)) && !key) {
      throw new HttpError(400, "invalid_idempotency_key", "The project submission key must be a UUID.");
    }
    const digest = key ? canonicalDigest({ name, ...(inventory ? { inventory } : { brief }), ...(planFirst && !autoGenerate && { planFirst: true }),
      ...(pixelEnginePreference !== "auto" && { pixelEnginePreference }) }) : null;
    const schedule = (id: string) => autoGenerate && !inventory && key
      ? enqueueCreation(studio, id, PlanBrief.parse(brief.characterPreset ? {...brief,budget:characterBudget(brief.characterPreset)} : brief), key, req.headers["x-pixelforge-public-proxy"] === "1") : undefined;
    const { project, created, creationId } = studio.db.transaction(() => {
      const existing = key && studio.db.get<{ project_id: string; request_digest: string }>(
        "SELECT project_id,request_digest FROM project_release_submissions WHERE id=:key", { key });
      if (existing) {
        if (existing.request_digest !== digest) throw new DomainFailure("idempotency_conflict", "This submission key was used for a different project.");
        return { project: getProject(studio.db, existing.project_id), created: false, creationId: schedule(existing.project_id) };
      }
      const project = createProject(studio.db, studio.clock, { name, pixelEnginePreference });
      addObservationFields({ projectId: project.id });
      if (inventory) saveReleaseInventory(studio, project.id, inventory);
      if (key) studio.db.run("INSERT INTO project_release_submissions VALUES (:key,:project,:digest)", { key, project: project.id, digest });
      return { project, created: true, creationId: schedule(project.id) };
    });
    addObservationFields({ projectId: project.id });
    if (inventory) observe("release.home_submitted", { created, slots: inventory.expectedCount, outcome: "ok" });
    return reply.code(created ? 201 : 200).send({ project, creationId, ...(inventory && { autoProduction: true }) });
  });

  const project = "/api/v1/projects/:projectId";
  app.patch<ProjectRoute>(`${project}/pixel-engine`, req => {
    localSettingsOnly(req.headers["x-pixelforge-public-proxy"] === "1");
    const { preference, expectedPreference } = readJson(req, ProjectEngineBody);
    const updated = setProjectPixelEngine(studio.db, studio.clock, req.params.projectId, preference, expectedPreference);
    observe("project.pixel_engine_changed", { preference, outcome: "ok" });
    return { project: updated };
  });
  const currentName = z.strictObject({ expectedName: ProjectBody.shape.name });
  const renameBody = currentName.extend(ProjectBody.shape);
  app.patch<ProjectRoute>(project, req => {
    if (req.headers["x-pixelforge-public-proxy"] === "1") throw new DomainFailure("capability_missing", "Project management requires a local workspace.");
    const body = readJson(req, renameBody);
    const updated = renameProject(studio.db, studio.clock, req.params.projectId, body.name, body.expectedName);
    observe("project.renamed", { outcome: "ok" });
    return { project: updated };
  });
  app.delete<ProjectRoute>(project, async req => {
    if (req.headers["x-pixelforge-public-proxy"] === "1") throw new DomainFailure("capability_missing", "Project management requires a local workspace.");
    const body = readJson(req, currentName);
    await removeProject(studio, req.params.projectId, body.expectedName);
    return { deleted: true };
  });
  app.get<ProjectRoute>(project, ({ params: { projectId } }) => {
    const current = getProject(studio.db, projectId);
    const style = current.activeStyleRevisionId
      ? getStyleRevision(studio.db, current.id, current.activeStyleRevisionId)
      : null;
    return { project: current, style };
  });
  app.post<ProjectRoute>(`${project}/style/references`,req=>changeReference(studio,req.params.projectId,readJson(req,ReferenceInput),req.headers["x-pixelforge-public-proxy"]==="1"));
  app.put<ProjectRoute>(`${project}/style/locks`, req => {
    const { expectedActiveStyleRevisionId, locks } = readJson(req, StyleLocksBody);
    const { projectId } = req.params;
    addObservationFields({ projectId });
    return measure("style.locks", () => ({
      style: setStyleLocks(studio.db, studio.clock, projectId, expectedActiveStyleRevisionId, locks),
    }), "api");
  });
  app.put<ProjectRoute>(`${project}/style`, (req) => {
    const body = readJson(req, StyleBody);
    return { style: publishStyleRevision(studio.db, studio.clock, req.params.projectId, body) };
  });
  app.get<{ Params: ProjectRoute["Params"] & { revisionId: string } }>(`${project}/style/:revisionId`, ({ params }) => {
    const style = getStyleRevision(studio.db, params.projectId, params.revisionId);
    return { style, references: styleReferences(studio.db, params.projectId, style.payload) };
  });
}

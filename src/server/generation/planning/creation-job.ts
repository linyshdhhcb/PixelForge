import { z } from "zod";
import { Id } from "@/contracts/common";
import { PlanBrief } from "@/contracts/asset-plan";
import { canonicalDigest } from "@/domain/canonical-json";
import { getProject } from "../../catalog/catalog";
import { DomainFailure } from "../../errors";
import type { HandlerContext, WorkerDeps } from "../../jobs/context";
import { observe } from "../../observability";
import { executionById, freezeExecution } from "../../runtime-settings";
import { confirmBatch, createBatch } from "../execution/workspace-batches";
import { createAssetPlan, lookupAssetPlan } from "./asset-harness";
import { assertVoxelBrief } from "./voxel-brief";

const CreationRequest = z.strictObject({
  type: z.literal("workspace-creation/1"),
  brief: PlanBrief,
  activityId: z.uuid(),
  publicProxy: z.boolean(),
  styleRevisionId: Id,
  executionId: z.string().length(64),
  targetKey: z.string().optional(),
  requestedForm: z.enum(["still","clip"]).optional(),
});

export function enqueueCreation(studio: WorkerDeps, projectId: string, brief: PlanBrief, key: string,
    publicProxy: boolean, targetKey?: string, requestedForm?: "still"|"clip") {
  const idempotencyKey = "creation:" + key;
  return studio.db.transaction(() => {
    const existing = studio.db.get<{ id: string; request_json: string }>(
      "SELECT id, request_json FROM jobs WHERE project_id=:p AND idempotency_key=:k", { p: projectId, k: idempotencyKey });
    if (existing) {
      const previous = CreationRequest.parse(JSON.parse(existing.request_json));
      if (previous.requestedForm !== requestedForm || previous.publicProxy !== publicProxy || previous.targetKey !== targetKey ||
          canonicalDigest(previous.brief) !== canonicalDigest(brief)) {
        throw new DomainFailure("idempotency_conflict", "This key belongs to another creation request.");
      }
      return existing.id;
    }
    const project = getProject(studio.db, projectId);
    const prior = brief.previousPlanId ? lookupAssetPlan(studio.db, projectId, brief.previousPlanId) : undefined;
    if (targetKey && !prior?.plan.intent.assets.some(asset => asset.key === targetKey)) {
      throw new DomainFailure("validation_failed", "The selected asset is outside the original plan.");
    }
    const production = brief.productionMode ?? (prior?.executionId ? executionById(studio, prior.executionId, publicProxy).production : "agent");
    assertVoxelBrief(brief, publicProxy, true, production, !!targetKey);
    const frozen = freezeExecution(studio, production, publicProxy, project.pixelEnginePreference, !!brief.characterPreset, !!brief.voxel);
    const request = CreationRequest.parse({ type: "workspace-creation/1", brief, activityId: key, publicProxy,
      styleRevisionId: project.activeStyleRevisionId, executionId: frozen.id, ...(targetKey && { targetKey }), ...(requestedForm && { requestedForm }) });
    // A lost planner lease may have consumed a model call. Do not replay it blindly.
    return studio.queue.enqueue({ projectId, kind: "generation", idempotencyKey, request, maxAttempts: 1 }).job.id;
  });
}

export async function executeCreation(ctx: HandlerContext, input: unknown) {
  const { brief, activityId, publicProxy, executionId, styleRevisionId, targetKey, requestedForm } = CreationRequest.parse(input);
  const projectId = ctx.job.project_id;
  ctx.checkpoint();
  await createAssetPlan(ctx, projectId, brief, undefined, publicProxy, activityId, {
    executionId, styleRevisionId, targetKey,
    // Called inside the transaction that inserts the plan. Fence the hand-off with the planner lease.
    attach({ planId, plan }) {
      ctx.checkpoint();
      const selected = plan.slots.filter(slot => slot.requirement === "required" && (!targetKey || slot.spec.key === targetKey));
      if (targetKey && !selected.length) throw new DomainFailure("coverage_incomplete", "The revised plan lost the selected asset.");
      if(requestedForm && (!selected.length || selected.some(slot =>
        slot.spec.form !== requestedForm || !!slot.spec.voxel))) {
        throw new DomainFailure("coverage_incomplete", "The plan does not match the requested output type.");
      }
      const slotIds = selected.filter(slot => slot.engine && !slot.blockedBy.length).map(slot => slot.id);
      const batch = slotIds.length ? createBatch(ctx, projectId, {
        entireProject: !targetKey, selections: [{ planId, digest: plan.digest, slotIds }],
      }, publicProxy) : null;
      // Release the queue slot before scheduling the first chunk, including on single-slot installations.
      ctx.queue.succeed(ctx.attempt, () => ({ planId, batchId: batch?.id ?? null }));
      const blocked = selected.find(slot => !slot.engine || slot.blockedBy.length);
      observe("batch.preview", { slots: selected.length, ready: slotIds.length, blocked: selected.length - slotIds.length,
        ...(blocked && { reason: blocked.blockedBy[0] ?? "capability_unavailable", preference: blocked.requestedPixelEngine, size: blocked.spec.size }),
        outcome: batch ? "ok" : "blocked" });
      if (batch) confirmBatch(ctx, projectId, batch.id, batch.digest, publicProxy);
    },
  });
}

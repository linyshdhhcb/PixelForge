import type { PlanIR, PlanSlot, SlotOutput } from "@/contracts/asset-plan";
import { canonicalDigest } from "@/domain/canonical-json";
import type { Db } from "../db/connection";
import { DomainFailure } from "../errors";
import { hasBlockedMaterialLicense } from "../catalog/library";
import { parseJson } from "../util";
import type { AssetRunRequest, SlotCheckpoint } from "./planning/asset-harness";
import { checkedRecipe } from "./engines/voxel/render";
import { compileVoxels } from "./engines/voxel/grid";

export function getCachedOutput(db: Db, projectId: string, digest: string): SlotOutput | null {
  const row = db.get<{ output_json: string }>(`SELECT o.output_json FROM asset_plan_outputs o
    JOIN asset_revisions r ON r.id = o.revision_id AND r.project_id = o.project_id
    JOIN assets a ON a.id = r.asset_id AND a.project_id = o.project_id
    LEFT JOIN revision_files f ON f.revision_id=r.id AND f.id=json_extract(o.output_json,'$.fileId') AND f.blob_sha256=json_extract(o.output_json,'$.sha256')
    WHERE r.id=json_extract(o.output_json,'$.revisionId') AND r.asset_id=json_extract(o.output_json,'$.assetId')
      AND (f.id IS NOT NULL OR json_extract(r.technical_report_json,'$.spec.production')='voxel-static')
      AND o.project_id = :project AND o.digest = :digest AND r.status = 'approved' AND a.archived_at IS NULL`,
    { project: projectId, digest });
  return parseJson<SlotOutput>(row?.output_json);
}

export type VoxelCheckpoint = SlotCheckpoint & { recipeDigest?: string; slotDigest?: string };

/** Bind recovery to the paid slot and the canonical recipe file, including when that blob was lost. */
export function voxelCheckpoint(slot: PlanSlot, value: unknown): VoxelCheckpoint {
  if (!slot.spec.voxel || slot.engine?.id !== "voxel") throw new DomainFailure("revision_conflict", "Invalid voxel engine.");
  const recipe = checkedRecipe(value, slot.spec.voxel.grid, slot.spec.palette.colors, slot.spec.voxel.recipe);
  const viewRecipe = recipe.parts.some(part => part.ops.some(op => op.op === "views"));
  if ((slot.engine.version==="2.0.0") !== viewRecipe || (slot.engine.version==="3.0.0")!==Boolean(recipe.slices))
    throw new DomainFailure("validation_failed", "Voxel recipe does not match the frozen engine.", {reason:"voxel_recipe_mismatch"});
  if (compileVoxels(recipe).components !== 1)
    throw new DomainFailure("validation_failed", "Disconnected voxel parts.", { reason: "voxel_detached" });
  return { recipe, recipeDigest: canonicalDigest(recipe), engine: slot.engine, slotDigest: slot.digest };
}

export function restoreVoxelCheckpoint(db: Db, project: string, slot: PlanSlot, output: SlotOutput) {
  const stored = db.get<{ report: string }>(`SELECT r.technical_report_json AS report FROM asset_revisions r
    JOIN assets a ON a.id=r.asset_id AND a.project_id=r.project_id
    WHERE r.project_id=:project AND r.id=:revision AND r.asset_id=:asset AND r.status='approved' AND a.archived_at IS NULL`,
    { project, revision: output.revisionId, asset: output.assetId });
  const prior = parseJson<{ recipe?: unknown; spec?: { production?: string }; engineVersion?: string; slotDigest?: string;
    referenceOnly?: boolean; voxelDigests?: Record<string, string> }>(stored?.report);
  if (!prior?.recipe || prior.spec?.production !== "voxel-static" || prior.engineVersion !== slot.engine?.version ||
      prior.slotDigest !== slot.digest || prior.referenceOnly || hasBlockedMaterialLicense(prior) ||
      prior.voxelDigests?.["voxel-recipe"] !== canonicalDigest(prior.recipe))
    throw new DomainFailure("coverage_incomplete", "The cached voxel recipe cannot be verified.",
      { slotId: slot.id, reason: "invalid_stored_delivery" });
  return voxelCheckpoint(slot, prior.recipe);
}

export function slotCacheKey(slot: PlanSlot, execution: Pick<AssetRunRequest, "planner" | "locale" | "artReferences" | "executionId">, linkedRevisions?: readonly string[]) {
  return canonicalDigest({ slot: slot.digest, ...(slot.engine?.id === "voxel" && ["2.0.0","3.0.0"].includes(slot.engine.version) && { finish:"material/4", viewExecution:execution.executionId ?? "missing" }), ...(slot.spec?.profile==="character" && slot.spec.form==="clip" && {framePolicy:"actor/1"}), ...(slot.spec?.character && { artPolicy:"material/1", character: slot.spec.character, reviewer: slot.engine?.configurationHash }), ...(slot.engine?.visualCheck && { reviewer: slot.engine.configurationHash }), ...(slot.engine?.stillArt && { stillArt: slot.engine.stillArt }), planner: execution.planner.fingerprint, artReferences: execution.artReferences, locale: execution.locale, linkedRevisions });
}

export function sharedRecipeKey(slot: PlanSlot, plan: Pick<PlanIR, "styleDigest" | "compilerVersion">, execution: Pick<AssetRunRequest, "planner" | "locale" | "artReferences">, revisions?: readonly string[]) {
  // Identity recipes reference a verified parent revision. Never reuse a shared state recipe.
  if(slot.spec.character)return null;
  if (slot.spec.production === "openbone" && slot.engine?.version.includes("+agent-rig.")) {
    const { variant, ...asset } = slot.spec;
    const { direction, action, color, playback } = variant;
    return canonicalDigest({ asset, direction, action, color, playback, style: plan.styleDigest, engine: slot.engine.version,
      model: execution.planner.fingerprint, artReferences: execution.artReferences, locale: execution.locale, revisions: revisions?.length ? revisions : undefined });
  }
  if (slot.spec.form !== "still" || (slot.spec.production !== "chest" && slot.spec.production !== "button")) return null;
  const { variant, ...asset } = slot.spec;
  return canonicalDigest({ asset, color: variant.color?.toLowerCase(), style: plan.styleDigest, engine: slot.engine?.version,
    compiler: plan.compilerVersion, model: execution.planner.fingerprint, artReferences: execution.artReferences, locale: execution.locale, revisions: revisions?.length ? revisions : undefined });
}

export function getSharedRecipe(db: Db, projectId: string, digest: string | null) {
  if (!digest) return null;
  const row = db.get<{ recipe_json: string }>(
    "SELECT recipe_json FROM pixelbolt_recipes WHERE project_id = :project AND digest = :digest", { project: projectId, digest });
  return parseJson<unknown>(row?.recipe_json);
}

export function artifactBytes(artifact: SlotOutput) {
  return artifact.bytes + (artifact.metadataBytes ?? 0) + (artifact.auxiliary?.reduce((total, file) => total + file.bytes, 0) ?? 0) +
    (artifact.sourceFiles?.reduce((total, file) => total + file.bytes, 0) ?? 0) +
    (artifact.modelFiles?.reduce((total, file) => total + file.bytes, 0) ?? 0);
}

export function precedingSlotOutput(db: Db, projectId: string, previousPlan: string | null, slotId: string): SlotOutput | null {
  const visited = new Set<string>();
  for (let planId = previousPlan; planId && visited.size < 20 && !visited.has(planId);) {
    visited.add(planId);
    const row = db.get<{ output_json: string }>(`SELECT o.output_json FROM asset_plan_outputs o
      JOIN asset_revisions r ON r.id = o.revision_id AND r.project_id = o.project_id
      JOIN assets a ON a.id = r.asset_id AND a.project_id = o.project_id
      WHERE o.project_id = :project AND r.status = 'approved' AND a.archived_at IS NULL
        AND json_extract(r.technical_report_json, '$.planId') = :plan
        AND json_extract(r.technical_report_json, '$.slotId') = :slot
      ORDER BY r.created_at DESC, r.id DESC LIMIT 1`,
    { project: projectId, plan: planId, slot: slotId });
    if (row) return parseJson<SlotOutput>(row.output_json);
    planId = db.get<{ previous_id: string | null }>(
      "SELECT previous_id FROM asset_plans WHERE project_id=:project AND id=:id", { project: projectId, id: planId })?.previous_id ?? null;
  }
  return null;
}

// Budgeting, cross-worker permits and rendering must agree on the full set
// of inputs, including the exact baseline revision for a map repair.
export function productionKeys(slot: PlanSlot, plan: Pick<PlanIR, "styleDigest" | "compilerVersion">,
    execution: Pick<AssetRunRequest, "planner" | "locale" | "artReferences" | "executionId">,
    dependencyRevisions: readonly string[], previous?: SlotOutput | null) {
  const base = slot.spec.production === "farm-map" && slot.spec.layout?.repair ? previous : undefined;
  const revisions = base ? [...dependencyRevisions, base.revisionId] : dependencyRevisions;
  return {
    cacheKey: slotCacheKey(slot, execution, revisions.length ? revisions : undefined),
    recipeKey: sharedRecipeKey(slot, plan, execution, revisions),
    base,
  };
}

// Admission and resume must predict the same cache hits for the same frozen DAG.
// Only an approved dependency revision can seed the next lookup. The worker
// rechecks ownership, checksums and the actual model allowance under its lease.
export function estimateProduction(db: Db, projectId: string, plan: PlanIR, previousPlanId: string | null,
    request: AssetRunRequest, slots: readonly PlanSlot[],
    checkpoints?: ReadonlyMap<string,{ recipe?: unknown; output?: SlotOutput } | null>) {
  const known = new Map<string, SlotOutput>();
  for (const [id, upstream] of Object.entries(request.upstreamJobs ?? {})) {
    const source = db.get<{ processed_json: string | null }>(`SELECT p.processed_json FROM job_parts p
      JOIN jobs j ON j.id=p.job_id AND j.project_id=:project WHERE j.id=:job AND p.part_key=:slot`,
      { project: projectId, job: upstream, slot: id });
    const output = parseJson<{output?:SlotOutput}>(source?.processed_json)?.output;
    if (output) known.set(id, output);
  }
  let modelEstimate = 0;
  let byteEstimate = 0;
  const shared = new Set<string>();
  for (const slot of slots) {
    const saved = checkpoints?.get(slot.id);
    if (saved?.output) {
      known.set(slot.id, saved.output);
      continue;
    }
    const revisions = slot.dependencies.map(id => known.get(id)?.revisionId);
    const previous = slot.spec.layout?.repair ? precedingSlotOutput(db, projectId, previousPlanId, slot.id) : null;
    const keys = revisions.every(id => typeof id === "string") ? productionKeys(slot, plan, request, revisions, previous) : null;
    const cached = keys ? getCachedOutput(db, projectId, keys.cacheKey) : null;
    if (cached) known.set(slot.id, cached);
    byteEstimate += cached ? artifactBytes(cached) : slot.engine?.outputBytes ?? 0;
    if (cached || saved?.recipe) continue;
    if (keys?.recipeKey) {
      if (shared.has(keys.recipeKey) || getSharedRecipe(db, projectId, keys.recipeKey)) continue;
      shared.add(keys.recipeKey);
    }
    modelEstimate += slot.engine?.modelRuns ?? 0;
  }
  return { modelEstimate, byteEstimate };
}

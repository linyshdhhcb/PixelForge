import type { PlanIR, PlanSlot, SlotOutput } from "@/contracts/asset-plan";
import { canonicalDigest } from "@/domain/canonical-json";
import type { Db } from "../db/connection";
import { parseJson } from "../util";
import type { AssetRunRequest } from "./planning/asset-harness";

export function getCachedOutput(db: Db, projectId: string, digest: string): SlotOutput | null {
  const row = db.get<{ output_json: string }>(`SELECT o.output_json FROM asset_plan_outputs o
    JOIN asset_revisions r ON r.id = o.revision_id AND r.project_id = o.project_id
    JOIN assets a ON a.id = r.asset_id AND a.project_id = o.project_id
    JOIN revision_files f ON f.revision_id=r.id AND f.id=json_extract(o.output_json,'$.fileId') AND f.blob_sha256=json_extract(o.output_json,'$.sha256')
    WHERE r.id=json_extract(o.output_json,'$.revisionId') AND r.asset_id=json_extract(o.output_json,'$.assetId')
      AND o.project_id = :project AND o.digest = :digest AND r.status = 'approved' AND a.archived_at IS NULL`,
    { project: projectId, digest });
  return parseJson<SlotOutput>(row?.output_json);
}

export function slotCacheKey(slot: PlanSlot, execution: Pick<AssetRunRequest, "planner" | "locale" | "artReferences">, linkedRevisions?: readonly string[]) {
  return canonicalDigest({ slot: slot.digest, planner: execution.planner.fingerprint, artReferences: execution.artReferences, locale: execution.locale, linkedRevisions });
}

export function sharedRecipeKey(slot: PlanSlot, plan: Pick<PlanIR, "styleDigest" | "compilerVersion">, execution: Pick<AssetRunRequest, "planner" | "locale" | "artReferences">, revisions?: readonly string[]) {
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
    (artifact.sourceFiles?.reduce((total, file) => total + file.bytes, 0) ?? 0);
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
    execution: Pick<AssetRunRequest, "planner" | "locale" | "artReferences">,
    dependencyRevisions: readonly string[], previous?: SlotOutput | null) {
  const base = slot.spec.production === "farm-map" && slot.spec.layout?.repair ? previous : undefined;
  const revisions = base ? [...dependencyRevisions, base.revisionId] : dependencyRevisions;
  return {
    cacheKey: slotCacheKey(slot, execution, revisions.length ? revisions : undefined),
    recipeKey: sharedRecipeKey(slot, plan, execution, revisions),
    base,
  };
}

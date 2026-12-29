import { animationRequirement } from "@/agent/animation-requirements";
import { readAssetChecklist, readNumberedAssets, requestedAssetCount } from "@/agent/project-inventory";
import type { PlanBrief } from "@/contracts/asset-plan";
import { VOXEL_SLOT_BYTES } from "@/contracts/voxel";
import { requestsVoxelOutput } from "@/domain/voxel-intent";
import { assertVoxelAccess } from "../../voxel-access";
import { DomainFailure } from "../../errors";

export function assertVoxelBrief(brief: PlanBrief, publicProxy: boolean, creating: boolean, production: "agent" | "image",
    inventoryOrPatch: boolean) {
  if (!brief.voxel) {
    if (requestsVoxelOutput(brief.prompt)) throw new DomainFailure("validation_failed",
      "Select voxel mode and supply grid and cellPx to request a 3D voxel delivery.", { reason: "voxel_opt_in" });
    return;
  }
  assertVoxelAccess(publicProxy, creating);
  if (brief.budget.maxOutputBytes < VOXEL_SLOT_BYTES) throw new DomainFailure("budget_exceeded",
    "Voxel delivery requires an output budget of at least 4 MiB.", { reason: "voxel_budget", minimum: VOXEL_SLOT_BYTES });
  if (production !== "agent" || brief.productionMode === "image" || brief.characterPreset || inventoryOrPatch ||
      (requestedAssetCount(brief.prompt) ?? 1) !== 1 || readAssetChecklist(brief.prompt) || readNumberedAssets(brief.prompt) ||
      animationRequirement(brief.prompt)) {
    throw new DomainFailure("validation_failed", "Request a single static voxel character, prop or scenery object in Agent mode.",
      { reason: "voxel_delivery" });
  }
}

import { animationRequirement } from "@/agent/animation-requirements";
import { readAssetChecklist, readNumberedAssets, requestedAssetCount } from "@/agent/project-inventory";
import type { PlanBrief } from "@/contracts/asset-plan";
import { VOXEL_SLOT_BYTES } from "@/contracts/voxel";
import { assertVoxelAccess } from "../../voxel-access";
import { DomainFailure } from "../../errors";

// A 2D sprite may use a voxel aesthetic. A request for editable geometry needs the explicit mode.
function requestsVoxelOutput(prompt: string) {
  if (/(?:\.vox\b|\.glb\b|\b(?:vox|glb)\b|体素(?:模型|文件)|\bvoxel\s+(?:model|file|mesh)s?\b)/i.test(prompt)) return true;
  if (/(?:\b2d\b|二维|平面|精灵图|\bsprites?\b|\bvoxel[- ]style\b|体素风)/i.test(prompt)) return false;
  return /体素|\bvoxels?\b|(?:3d|三维)\s*(?:立体)?(?:像素|模型|pixel\b)/i.test(prompt);
}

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
    throw new DomainFailure("validation_failed", "Request a single static voxel prop or scenery object in Agent mode.",
      { reason: "voxel_delivery" });
  }
}

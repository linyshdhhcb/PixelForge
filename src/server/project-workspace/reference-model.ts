import { rasterIR } from "@/contracts/asset-ir";
import type { AssetSpec, SlotOutput } from "@/contracts/asset-plan";
import { VOXEL_FILES, VOXEL_SLOT_BYTES, VoxelRecipe, type VoxelFileKind } from "@/contracts/voxel";
import { canonicalDigest, canonicalJson } from "@/domain/canonical-json";
import { sha256Hex } from "@/domain/manifest/verify-files";
import type { RevisionView } from "../catalog/catalog";
import { hasBlockedMaterialLicense } from "../catalog/library";
import { DomainFailure } from "../errors";
import { validateVoxelInventory } from "../export/voxel-package";
import { assertRenderedDelivery, voxelSlotOutput } from "../generation/delivery-integrity";
import { voxelSectionEngine } from "../generation/engines/voxel/engine";
import type { publishReferenceFiles } from "./reference-candidates";

export { readReferencePreview } from "../export/voxel-package";

type Files = Parameters<typeof publishReferenceFiles>[2];

function invalid(): never {
  throw new DomainFailure("validation_failed", "The local model is incomplete or does not match the selected reference.");
}

/** Render the already constructed geometry. No preparation step, planner or external inputs. */
export async function renderReferenceModel(recipe: VoxelRecipe, cellPx: 64 | 128) {
  const parsed = VoxelRecipe.safeParse(recipe);
  if (!parsed.success || parsed.data.version !== "voxel-recipe/3") invalid();
  const checked = parsed.data;
  const recipeKey = canonicalDigest(checked);
  const key = "voxel-" + recipeKey.slice(0, 16);
  const spec: AssetSpec = {
    key, name: "Reference model", description: "Local static model", profile: "prop", production: "voxel-static",
    form: "still", size: cellPx, variant: { key: "default", label: "Default" },
    palette: { policy: "strict", colors: checked.palette },
    voxel: { grid: checked.grid, camera: "voxel-camera/1", recipe: checked.version, mesh: "voxel-mesh/1", cellsPerMeter: 16 },
  };
  if (!voxelSectionEngine.supports(spec)) invalid();
  const image = await voxelSectionEngine.generate(checked, spec, {
    workDir: "", signal: new AbortController().signal, dependencies: [], readDependency: async () => invalid(),
  });
  assertRenderedDelivery({ id: key, spec, engine: null }, image);
  const metrics = voxelSectionEngine.inspect(image);
  const files: Files = [];
  const voxelDigests: Record<string, string> = {};
  function add(kind: VoxelFileKind, data: Uint8Array, metadata: Record<string, unknown>) {
    const { key: fileKey, role, mime } = VOXEL_FILES[kind];
    voxelDigests[fileKey] = sha256Hex(data);
    files.push({ fileKey, role, idx: 0, data, blob: { mime, modality: mime === "image/png" ? "raster" : "data", metadata } });
  }
  add("cover", image.png, { width: cellPx, height: cellPx });
  add("atlas", image.auxiliary![0]!.png, { width: cellPx * 8, height: cellPx });
  add("metadata", Buffer.from(canonicalJson(image.metadata)), { purpose: "voxel-views" });
  for (const model of image.modelFiles!) add(model.format, model.bytes, { format: model.format });
  const raster = rasterIR(image, voxelDigests[VOXEL_FILES.cover.key]!);
  const report: Record<string, unknown> = {
    engine: voxelSectionEngine.id, engineVersion: voxelSectionEngine.version, recipe: checked,
    recipeKey, voxelDigests, spec, raster, ...metrics,
  };
  const payload = { itemKey: key, representations: [{
    role: "world", state: "default", fileId: VOXEL_FILES.cover.key, rect: [0, 0, cellPx, cellPx],
    sourceOffset: [0, 0], logicalSize: [cellPx, cellPx], pivot: image.pivot,
  }] };
  return { files, report, payload, family: "item" as const, kind: "misc" as const };
}

function inventory(revision: RevisionView) {
  const report = revision.technicalReport as { referenceRootId?: string; referencePlan?: unknown; referenceOnly?: boolean } | null;
  const edited = revision.origin === "edit" && revision.status === "approved" && report?.referenceRootId && !report.referencePlan;
  if ((revision.origin !== "local_process" && !edited) || report?.referenceOnly || hasBlockedMaterialLicense(report)) invalid();
  const entries = validateVoxelInventory(revision);
  if (entries.reduce((sum, entry) => sum + entry.file.bytes, 0) > VOXEL_SLOT_BYTES) invalid();
  for (const { kind, file, size } of entries) {
    if ((kind === "cover" || kind === "atlas") &&
      (file.metadata.width !== size * (kind === "cover" ? 1 : 8) || file.metadata.height !== size)) invalid();
  }
  return entries;
}

export function checkReferenceModel(revision: RevisionView) {
  if (revision.status !== "candidate" && revision.status !== "approved") invalid();
  return inventory(revision);
}

/** Describes a review decision, including discard. This DTO never grants file access. */
export function referenceModelOutput(revision: RevisionView, title: string): SlotOutput {
  const entries = inventory(revision);
  const size = entries[0]!.size;
  if (size !== 64 && size !== 128) invalid();
  return voxelSlotOutput(revision.assetId, revision.id, title, size, kind => {
    const { id, sha256, bytes } = entries.find(entry => entry.kind === kind)!.file;
    return { fileId: id, sha256, bytes };
  });
}

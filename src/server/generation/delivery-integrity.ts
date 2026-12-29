import { lstat } from "node:fs/promises";
import { inspectFrames, readAtlas } from "@/lib/media/frame-quality";
import type { PlanSlot, SlotOutput } from "@/contracts/asset-plan";
import { VOXEL_FILES, VOXEL_MODEL_FORMATS, type VoxelFileKind } from "@/contracts/voxel";
import { canonicalJson } from "@/domain/canonical-json";
import { clipPlayback } from "@/domain/production/animation-playback";
import { readAsepriteHeader } from "@/lib/media/aseprite";
import { readPngInfo } from "@/lib/media/png";
import type { Db } from "../db/connection";
import { DomainFailure } from "../errors";
import type { BlobStore } from "../storage/blob-store";
import type { Graphic } from "@/contracts/asset-ir";
import { hasBlockedMaterialLicense } from "../catalog/library";
import { validReferenceVoxel } from "../export/voxel-package";
import { checkVoxelBytes } from "./engines/voxel/render";

type Delivery = Pick<SlotOutput, "width" | "height" | "preview"> & {
  sourceFiles?: readonly { format: string }[];
  modelFiles?: readonly { format: string }[];
  metadata?: unknown;
  metadataFileId?: string;
  auxiliary?: readonly { key: string; width: number; height: number }[];
};

function hasVoxelModels(files: Delivery["modelFiles"]) {
  return Array.isArray(files) && files.length === VOXEL_MODEL_FORMATS.length &&
    VOXEL_MODEL_FORMATS.every(format => files.some(file => file?.format === format));
}

// Check the promised deliverable at the engine boundary, before automatic approval.
// This applies to fresh renders, persisted outputs and independent quality reports.
export function deliveryMismatch(slot: Pick<PlanSlot, "spec" | "engine">, output: Delivery) {
  const { spec } = slot;
  const { preview } = output;
  if (spec.production === "voxel-static") {
    const atlas = output.auxiliary?.[0];
    if (preview || output.sourceFiles?.length || output.width !== spec.size || output.height !== spec.size ||
        output.auxiliary?.length !== 1 || atlas?.key !== "atlas" || atlas.width !== 8 * spec.size || atlas.height !== spec.size)
      return "invalid_voxel_views";
    if (!output.metadata && !output.metadataFileId) return "missing_voxel_metadata";
    if (!hasVoxelModels(output.modelFiles)) return "invalid_voxel_models";
  } else if (output.modelFiles !== undefined) return "unexpected_voxel_models";
  if (slot.engine?.id === "aseprite" && !output.sourceFiles?.some(file => file.format === "aseprite"))
    return "missing_editable_source";
  if (spec.form === "clip") {
    if (preview?.kind !== "animation" || preview.frames.length < 2) return "missing_animation";
    if (spec.frameCount && preview.frames.length !== spec.frameCount) return "incorrect_animation_frame_count";
    const playback = spec.production === "openbone" ? spec.variant.playback : clipPlayback(spec);
    if (!preview.playback || playback && preview.playback !== playback) return "incorrect_playback";
    for (const frame of preview.frames) {
      if (!frame.durationMs || !Number.isInteger(frame.durationMs) || frame.durationMs < 1) return "invalid_frame_time";
      if (frame.rect[2] !== spec.size || frame.rect[3] !== spec.size) return "invalid_frame_size";
    }
  } else if (preview?.kind === "animation") return "unexpected_animation";
  const atlas = preview?.kind === "layers" ? output.auxiliary?.find(file => file.key === "layers") ?? output : output;
  for (const { rect: [x, y, w, h] } of preview?.frames ?? []) {
    if (![x, y, w, h].every(Number.isInteger) || x < 0 || y < 0 || w < 1 || h < 1 ||
        x + w > atlas.width || y + h > atlas.height) return "frame_outside_canvas";
  }
}

export function assertRenderedDelivery(slot: Pick<PlanSlot, "id" | "spec" | "engine">, image: Graphic) {
  const fail = (reason: string) => {
    throw new DomainFailure("validation_failed", "The rendered files do not match the planned delivery.",
      { reason, slotId: slot.id });
  };
  const issue = deliveryMismatch(slot, image);
  if (issue) fail(issue);
  if (slot.spec.production === "voxel-static") {
    const model = (format: typeof VOXEL_MODEL_FORMATS[number]) => image.modelFiles!.find(file => file.format === format)!.bytes;
    checkVoxelBytes({ cover: image.png, atlas: image.auxiliary![0]!.png, metadata: Buffer.from(canonicalJson(image.metadata)),
      vox: model("vox"), glb: model("glb"), "voxel-recipe": model("voxel-recipe") });
  }
  for (const raster of [image, ...(image.auxiliary ?? [])]) {
    const info = readPngInfo(raster.png);
    if (!info || info.width !== raster.width || info.height !== raster.height) fail("invalid_raster_size");
  }
  for (const source of image.sourceFiles ?? []) {
    const header = readAsepriteHeader(source.bytes);
    const count = image.preview?.kind === "animation" ? image.preview.frames.length : 1;
    if (!header || header.width !== slot.spec.size || header.height !== slot.spec.size || header.frames !== count)
      fail("invalid_editable_source");
  }
}

function deliveryFiles(output: SlotOutput) {
  return [
    { key: "prop", role: "normalized", id: output.fileId, sha: output.sha256, bytes: output.bytes },
    ...(output.metadataFileId || output.metadataSha256 || output.metadataBytes
      ? [{ key: "metadata", role: "metadata", id: output.metadataFileId, sha: output.metadataSha256, bytes: output.metadataBytes }] : []),
    ...(output.auxiliary ?? []).map(file => ({ key: file.key, role: file.key, id: file.fileId, sha: file.sha256, bytes: file.bytes })),
    ...(output.sourceFiles ?? []).map(file => ({ key: file.format + "-source", role: "editable-source", id: file.fileId, sha: file.sha256, bytes: file.bytes })),
    ...(output.modelFiles ?? []).map(file => ({ key: VOXEL_FILES[file.format]?.key, role: VOXEL_FILES[file.format]?.role,
      id: file.fileId, sha: file.sha256, bytes: file.bytes })),
  ];
}

/** Rehydrate every reference from a single approved revision, never from the previously selected atlas. */
export function voxelRevision(db: Db, project: string, asset: string, revision: string, title: string,
  expectedSlot?: PlanSlot): SlotOutput | null {
  const scope = { project, asset, revision };
  const row = db.get<{ report: string; origin: string; styleRevisionId: string | null }>(
    `SELECT r.technical_report_json AS report, r.origin, r.style_revision_id AS styleRevisionId FROM asset_revisions r
    JOIN assets a ON a.id=r.asset_id AND a.project_id=r.project_id
    WHERE r.id=:revision AND r.project_id=:project AND r.asset_id=:asset AND (r.origin='generation' OR
      (r.origin='local_process' AND :allowReference=1) OR
      (r.origin='edit' AND json_extract(r.technical_report_json,'$.engineVersion')='3.0.0'
       AND json_extract(r.technical_report_json,'$.workspaceEdit.version')=1
       AND json_extract(r.technical_report_json,'$.workspaceEdit.strategy')='voxel-selection'
       AND json_type(r.technical_report_json,'$.workspaceEdit.machinePassed')='true'
       AND json_extract(r.technical_report_json,'$.workspaceEdit.sourceRevisionId')=r.predecessor_id))
      AND r.status='approved' AND a.archived_at IS NULL`, { ...scope, allowReference: expectedSlot ? 0 : 1 });
  if (!row?.report) return null;
  const report = JSON.parse(row.report);
  if (row.origin === "local_process" && !validReferenceVoxel({ id: revision, projectId: project, assetId: asset,
    styleRevisionId: row.styleRevisionId, technicalReport: report })) return null;
  if (report?.spec?.production !== "voxel-static" || !["1.0.0", "2.0.0","3.0.0"].includes(report.engineVersion) ||
      expectedSlot && report.engineVersion !== expectedSlot.engine?.version ||
      expectedSlot && report.slotDigest !== expectedSlot.digest ||
      report.referenceOnly || hasBlockedMaterialLicense(report)) return null;
  const size = report.spec.size;
  if (size !== 64 && size !== 128) return null;
  const files = db.all<{ fileId: string; key: string; role: string; idx: number; sha256: string; bytes: number;
    mime: string; modality: string; width: number | null; height: number | null }>(
    `SELECT f.id AS fileId, f.file_key AS key, f.role, f.idx, f.blob_sha256 AS sha256, b.bytes, b.mime, b.modality,
      json_extract(b.metadata_json,'$.width') AS width, json_extract(b.metadata_json,'$.height') AS height
      FROM revision_files f JOIN blobs b ON b.sha256=f.blob_sha256
      WHERE f.revision_id=:revision AND f.project_id=:project`, { project, revision });
  const kinds = Object.keys(VOXEL_FILES) as VoxelFileKind[];
  if (files.length !== kinds.length || Object.keys(report.voxelDigests ?? {}).length !== kinds.length) return null;
  const byKey = new Map(files.map(file => [file.key, file]));
  for (const kind of kinds) {
    const rule = VOXEL_FILES[kind], file = byKey.get(rule.key);
    const raster = kind === "cover" || kind === "atlas";
    if (!file || file.role !== rule.role || file.idx !== 0 || file.mime !== rule.mime ||
        file.modality !== (raster ? "raster" : "data") || !Number.isSafeInteger(file.bytes) || file.bytes < 1 ||
        file.bytes > rule.maxBytes || !/^[a-f0-9]{64}$/.test(file.sha256) || file.sha256 !== report.voxelDigests[rule.key] ||
        raster && (file.width !== (kind === "cover" ? size : size * 8) || file.height !== size)) return null;
  }
  function ref(kind: VoxelFileKind) {
    const { fileId, sha256, bytes } = byKey.get(VOXEL_FILES[kind].key)!;
    return { fileId, sha256, bytes };
  }
  return voxelSlotOutput(asset, revision, title, size, ref);
}

export function voxelSlotOutput(asset: string, revision: string, title: string, size: 64 | 128,
  ref: (kind: VoxelFileKind) => Pick<SlotOutput, "fileId" | "sha256" | "bytes">): SlotOutput {
  const metadata = ref("metadata");
  return { assetId: asset, revisionId: revision, title, ...ref("cover"), width: size, height: size,
    metadataFileId: metadata.fileId, metadataBytes: metadata.bytes, metadataSha256: metadata.sha256,
    auxiliary: [{ key: "atlas", width: 8 * size, height: size, ...ref("atlas") }],
    modelFiles: VOXEL_MODEL_FORMATS.map(format => ({ format, ...ref(format) })) };
}

export function registeredDelivery(db: Db, project: string, output: SlotOutput, slot?: PlanSlot) {
  if (output.modelFiles !== undefined) {
    const actual = voxelRevision(db, project, output.assetId, output.revisionId, output.title, slot);
    if (!actual || !hasVoxelModels(output.modelFiles) || output.width !== actual.width || output.height !== actual.height ||
        output.preview || output.sourceFiles?.length ||
        output.auxiliary?.length !== 1 || output.auxiliary[0]?.width !== actual.width * 8 ||
        output.auxiliary[0]?.height !== actual.height) return false;
    const files = deliveryFiles(output);
    return deliveryFiles(actual).every(entry => files.some(file => file.id === entry.id && file.key === entry.key &&
      file.role === entry.role && file.sha === entry.sha && file.bytes === entry.bytes));
  }
  const registered = db.all<{ id: string; key: string; role: string; sha: string; bytes: number }>(`
    SELECT f.id, f.role, f.file_key AS key, f.blob_sha256 AS sha, b.bytes
      FROM asset_revisions r JOIN assets a ON a.id=r.asset_id AND a.project_id=r.project_id
      JOIN revision_files f ON f.revision_id=r.id JOIN blobs b ON b.sha256=f.blob_sha256
      WHERE r.id=:revision AND r.project_id=:project AND r.asset_id=:asset AND r.status='approved' AND a.archived_at IS NULL`,
    { project, revision: output.revisionId, asset: output.assetId });
  const files = deliveryFiles(output);
  return files.length === registered.length && registered.every(row => files.some(file =>
    file.id === row.id && file.key === row.key && file.role === row.role && file.sha === row.sha && file.bytes === row.bytes));
}

export async function verifyDeliveryFiles(blobs: BlobStore, output: SlotOutput) {
  if (output.modelFiles !== undefined && (!hasVoxelModels(output.modelFiles) || !output.metadataFileId ||
      output.auxiliary?.length !== 1 || output.auxiliary[0]?.key !== "atlas")) return false;
  for (const file of deliveryFiles(output)) {
    if (!file.sha || !/^[a-f0-9]{64}$/.test(file.sha)) return false;
    if (output.modelFiles) {
      const stat = await lstat(blobs.pathFor(file.sha)).catch(() => null);
      if (!stat?.isFile() || stat.size !== file.bytes) return false;
    }
    if (!await blobs.verify(file.sha)) return false;
  }
  return true;
}

/** Empty cells are valid for dissolving effects. Only actor clips require a visible subject. */
export async function inspectActorFrames(slot: Pick<PlanSlot,"id"|"spec">, image: Pick<Graphic,"png"|"preview">) {
  if(slot.spec.profile!=="character" || slot.spec.form!=="clip" || image.preview?.kind!=="animation") return;
  let report;
  try{
    report=inspectFrames(await readAtlas(image.png), image.preview.frames).summary;
  }catch{
    throw new DomainFailure("validation_failed","Cannot inspect actor frames.",{slotId:slot.id,reason:"invalid_actor_atlas"});
  }
  if(report.empty.length)throw new DomainFailure("validation_failed","Actor frame has no visible pixels.",{
    slotId:slot.id,reason:"empty_actor_frame",frameIndexes:report.empty,
  });
  return report;
}

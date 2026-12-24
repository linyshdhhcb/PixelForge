import { inspectFrames, readAtlas } from "@/lib/media/frame-quality";
import type { PlanSlot, SlotOutput } from "@/contracts/asset-plan";
import { clipPlayback } from "@/domain/production/animation-playback";
import { readAsepriteHeader } from "@/lib/media/aseprite";
import { readPngInfo } from "@/lib/media/png";
import type { Db } from "../db/connection";
import { DomainFailure } from "../errors";
import type { BlobStore } from "../storage/blob-store";
import type { Graphic } from "@/contracts/asset-ir";

type Delivery = Pick<SlotOutput, "width" | "height" | "preview"> & {
  sourceFiles?: readonly { format: string }[];
  auxiliary?: readonly { key: string; width: number; height: number }[];
};

// Check the promised deliverable at the engine boundary, before automatic approval.
// This applies to fresh renders, persisted outputs and independent quality reports.
export function deliveryMismatch(slot: PlanSlot, output: Delivery) {
  const { spec } = slot;
  const { preview } = output;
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

export function assertRenderedDelivery(slot: PlanSlot, image: Graphic) {
  const fail = (reason: string) => {
    throw new DomainFailure("validation_failed", "The rendered files do not match the planned delivery.",
      { reason, slotId: slot.id });
  };
  const issue = deliveryMismatch(slot, image);
  if (issue) fail(issue);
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
  ];
}

export function registeredDelivery(db: Db, project: string, output: SlotOutput) {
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
  for (const file of deliveryFiles(output)) {
    if (!file.sha || !await blobs.verify(file.sha)) return false;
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

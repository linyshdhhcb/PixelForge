import { writeFile } from "node:fs/promises";
import path from "node:path";
import { createAsset, getAsset, publishRevision, reviewRevision } from "../../catalog/catalog";
import { DomainFailure } from "../../errors";
import type { PublishFile } from "../../catalog/assets";
import type { HandlerContext } from "../../jobs/context";
import type { StoredBlob } from "../../storage/blob-store";
import { rasterIR, type Graphic } from "@/contracts/asset-ir";
import type { SlotOutput } from "@/contracts/asset-plan";
import { VOXEL_FILES, VOXEL_MODEL_FORMATS } from "@/contracts/voxel";

type StoredRaster = Pick<NonNullable<SlotOutput["auxiliary"]>[number], "key" | "width" | "height"> & { stored: StoredBlob };
type StoredSource = Pick<NonNullable<SlotOutput["sourceFiles"]>[number], "format"> & { stored: StoredBlob };
type StoredModel = Pick<NonNullable<SlotOutput["modelFiles"]>[number], "format"> & { stored: StoredBlob };

type GeneratedProp = {
  name: string;
  kind: string;
  itemKey: string;
  size: number;
  styleRevisionId: string;
  origin?: "generation" | "import";
  image: { png: Uint8Array; pivot: readonly number[]; foreground: number; paletteColors: number;
    width?: number; height?: number; catalog?: Graphic["catalog"]; preview?: Graphic["preview"] };
  provenance: Record<string, unknown>;
  inputRevisions?: string[];
  state?: string;
  role?: "icon" | "world";
  previous?: Pick<SlotOutput, "assetId" | "revisionId"> | null;
  result: Record<string, unknown>;
};

export async function stageProp(ctx: HandlerContext, png: Uint8Array, name = "prop") {
  const stagedFile = path.join(ctx.workDir, `${name}.png`);
  await writeFile(stagedFile, png, { flag: "wx" });
  ctx.checkpoint();
  return ctx.blobs.putFile(stagedFile);
}

export function recordGeneratedProp(ctx: HandlerContext, input: GeneratedProp, stored: StoredBlob,
  metadata?: StoredBlob, auxiliary: StoredRaster[] = [], sources: StoredSource[] = [], models: StoredModel[] = []) {
  const { job, db, clock } = ctx;
  const projectId = job.project_id;
  const { size, image, styleRevisionId } = input;
  const width = image.width ?? size;
  const height = image.height ?? size;
  const family = image.catalog?.family ?? "item";
  const kind = image.catalog?.kind ?? input.kind;
  const layers = auxiliary.find(file => file.key === "layers");
  const voxel = (input.provenance.spec as { production?: string } | undefined)?.production === "voxel-static";
  if (voxel ? !metadata || sources.length || auxiliary.length !== 1 || auxiliary[0]?.key !== "atlas" ||
      models.length !== VOXEL_MODEL_FORMATS.length || !VOXEL_MODEL_FORMATS.every(format => models.some(file => file.format === format))
    : models.length) throw new DomainFailure("validation_failed", "Invalid voxel file set", { reason: "voxel_file_set" });
  const prior = input.previous && getAsset(db, projectId, input.previous.assetId);
  const reuse = prior && prior.family === family && prior.kind === kind;
  if (reuse && prior.approvedRevisionId !== input.previous?.revisionId) {
    throw new DomainFailure("revision_conflict", "The asset has a newer approved revision", { assetId: prior.id });
  }
  const asset = reuse ? prior : createAsset(db, clock, { projectId, family, kind, name: input.name });
  const files: PublishFile[] = [{
    fileKey: "prop", role: "normalized", idx: 0,
    blob: { sha256: stored.sha256, bytes: stored.bytes, mime: "image/png", modality: "raster", metadata: { width, height } },
  }];
  if (metadata) files.push({
    fileKey: "metadata", role: "metadata", idx: 0,
    blob: { sha256: metadata.sha256, bytes: metadata.bytes, mime: "application/json", modality: "data",
      metadata: { purpose: voxel ? "voxel-views" : image.catalog?.family === "vfx" ? "vfx-delivery"
        : image.catalog?.kind === "tilemap" ? "map-delivery" : input.origin === "import" ? "rig-import-delivery" : "pixelbolt-delivery" } },
  });
  files.push(...auxiliary.map(({ key, width, height, stored }) => ({
    fileKey: key, role: key, idx: 0,
    blob: { sha256: stored.sha256, bytes: stored.bytes, mime: "image/png" as const, modality: "raster" as const, metadata: { width, height } },
  })));
  files.push(...sources.map(({ format, stored }) => ({
    fileKey: `${format}-source`, role: "editable-source", idx: 0,
    blob: { sha256: stored.sha256, bytes: stored.bytes, mime: "application/octet-stream", modality: "data" as const, metadata: { format } },
  })));
  for (const { format, stored } of models) {
    const { key, role, mime } = VOXEL_FILES[format];
    files.push({ fileKey: key, role, idx: 0, blob: {
      sha256: stored.sha256, bytes: stored.bytes, mime, modality: "data", metadata: { format },
    } });
  }
  const revision = publishRevision(db, clock, {
    projectId, assetId: asset.id, styleRevisionId, origin: input.origin ?? "generation", jobAttemptId: ctx.attempt.id,
    payload: image.catalog?.payload ?? {
      itemKey: input.itemKey,
      representations: [{
        role: input.role ?? "world", state: input.state ?? "default", fileId: "prop", rect: [0, 0, width, height], sourceOffset: [0, 0],
        logicalSize: [width, height], pivot: image.pivot,
      }],
    },
    files,
    edges: input.inputRevisions?.map((toRevisionId, ordinal) => ({ toRevisionId, role: "production-input", ordinal, runtime: false })),
    technicalReport: { ...input.provenance,
      ...(voxel && { voxelDigests: Object.fromEntries(files.map(file => [file.fileKey, file.blob.sha256])) }),
      raster: rasterIR({ width, height, pivot: image.pivot, preview: image.preview }, stored.sha256,
        layers && { width: layers.width, height: layers.height, sha256: layers.stored.sha256 }),
      foreground: image.foreground, paletteColors: image.paletteColors },
  });
  reviewRevision(db, clock, {
    projectId, assetId: asset.id, revisionId: revision.id, decision: "approve", expectedActiveRevisionId: asset.approvedRevisionId, reason: null,
  });
  const file = revision.files.find(file => file.fileKey === "prop");
  const sidecar = revision.files.find(file => file.fileKey === "metadata");
  if (!file) throw new Error("Generated revision has no PNG");
  const extras = auxiliary.map(({ key, width, height, stored }) => ({
    key, fileId: revision.files.find(file => file.fileKey === key)!.id, sha256: stored.sha256, bytes: stored.bytes, width, height,
  }));
  return { ...input.result, assetId: asset.id, revisionId: revision.id, fileId: file.id, sha256: stored.sha256,
    bytes: stored.bytes, width, height, title: input.name, ...(image.preview && { preview: image.preview }),
    ...(metadata && sidecar && { metadataFileId: sidecar.id, metadataSha256: metadata.sha256, metadataBytes: metadata.bytes }),
    ...(models.length > 0 && { modelFiles: models.map(({ format, stored }) => ({
      format, fileId: revision.files.find(file => file.fileKey === VOXEL_FILES[format].key)!.id,
      sha256: stored.sha256, bytes: stored.bytes,
    })) }),
    ...(extras.length > 0 && { auxiliary: extras }), ...(sources.length && { sourceFiles: sources.map(({ format, stored }) => ({
      format, fileId: revision.files.find(file => file.fileKey === `${format}-source`)!.id, sha256: stored.sha256, bytes: stored.bytes,
    })) }) };
}

export async function publishGeneratedProp(ctx: HandlerContext, input: GeneratedProp) {
  const stored = await stageProp(ctx, input.image.png);
  ctx.queue.setStage(ctx.attempt, "publish");
  ctx.queue.succeed(ctx.attempt, () => recordGeneratedProp(ctx, input, stored));
}

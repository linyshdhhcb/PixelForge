import { parseRevisionPayload } from "@/contracts";
import type { ReferencePreview } from "@/contracts/reference-derivation";
import { entryRefs } from "@/domain/manifest/refs";
import { sha256Hex } from "@/domain/manifest/verify-files";
import { getAsset, type RevisionFileView, type RevisionView } from "../catalog/catalog";
import { isVoxelRevision } from "../catalog/library";
import { DomainFailure } from "../errors";
import type { WorkerDeps } from "../jobs/context";
import { inspectReference } from "./style-references";
import { availableImage, outputFor, sourceEdges, sourceFor } from "./workspace-revisions";

type Reader = Pick<WorkerDeps, "db" | "blobs">;
const limit = 4_194_304;

function invalid(reason: string): never {
  throw new DomainFailure("validation_failed", "Select an intact, approved, standalone PNG.", { reason });
}

function source(db: Reader["db"], projectId: string, assetId: string, revisionId: string) {
  const revision = sourceFor(db, projectId, assetId, revisionId);
  if (revision.status !== "approved") invalid("reference_not_approved");
  const report = revision.technicalReport as {
    referenceOnly?: boolean;
    spec?: { form?: string; character?: unknown };
    recipe?: { type?: string };
    raster?: { preview?: unknown };
  } | null;
  if (report?.referenceOnly) invalid("reference_style_only");
  if (isVoxelRevision(revision) || (report?.spec?.form && report.spec.form !== "still") ||
    report?.spec?.character || report?.recipe?.type === "identity/1" || report?.raster?.preview ||
    outputFor(db, projectId, revision)?.preview) invalid("reference_not_static");
  if (sourceEdges(db, projectId, revisionId).some(edge => edge.runtime)) invalid("reference_dependency");
  const image = availableImage(revision);
  if (image.frame.role !== "normalized") invalid("reference_png");
  return { revision, ...image };
}

async function readFile(blobs: Reader["blobs"], file: RevisionFileView) {
  if (!Number.isSafeInteger(file.bytes) || file.bytes < 1 || file.bytes > limit) invalid("reference_size");
  // Bound the read even if the stored file was replaced after registration.
  const bytes = Buffer.alloc(file.bytes);
  let offset = 0;
  try {
    for await (const chunk of blobs.stream(file.sha256)) {
      if (offset + chunk.length > file.bytes) return invalid("reference_file");
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
  } catch {
    return invalid("reference_file");
  }
  if (offset !== file.bytes || sha256Hex(bytes) !== file.sha256) invalid("reference_file");
  return bytes;
}

// Earlier revisions may keep their frame list only in the registered JSON sidecar.
async function checkSidecar(blobs: Reader["blobs"], revision: RevisionView) {
  const file = revision.files.find(f => f.fileKey === "metadata");
  if (!file) return;
  if (file.mime !== "application/json") invalid("reference_file");
  const bytes = await readFile(blobs, file);
  let metadata;
  try {
    metadata = JSON.parse(bytes.toString("utf8"));
  } catch {
    return invalid("reference_file");
  }
  if (metadata?.preview) invalid("reference_not_static");
}

// Some PNG decoders expose only the first APNG frame in their page count.
function rejectAnimation(png: Buffer) {
  for (let offset = 8; offset + 12 <= png.length; offset += 12 + png.readUInt32BE(offset)) {
    const type = png.toString("latin1", offset + 4, offset + 8);
    if (type === "acTL" || type === "fcTL" || type === "fdAT") invalid("reference_not_static");
    if (type === "IEND") return;
  }
  invalid("reference_png");
}

/** Server-only. Recheck the active selection after asynchronous file I/O and decoding. */
export async function readReference(
  studio: Reader, projectId: string, assetId: string, revisionId: string,
): Promise<{ preview: ReferencePreview; png: Uint8Array; revision: RevisionView }> {
  const { db, blobs } = studio;
  const selected = source(db, projectId, assetId, revisionId);
  const [png] = await Promise.all([readFile(blobs, selected.frame), checkSidecar(blobs, selected.revision)]);
  rejectAnimation(png);
  const { bounds, facts } = await inspectReference(png);
  const { revision, frame, width, height } = source(db, projectId, assetId, revisionId);
  if (selected.frame.id !== frame.id || selected.frame.sha256 !== frame.sha256 || frame.bytes !== png.length)
    throw new DomainFailure("revision_conflict", "The source file changed during inspection.");
  if (facts.width !== width || facts.height !== height) invalid("reference_size");

  const asset = getAsset(db, projectId, assetId);
  const parsed = parseRevisionPayload(asset.family, asset.kind, revision.payload);
  if (!parsed.success || asset.kind === "clip") invalid("reference_not_static");
  const rasters = entryRefs(parsed.entry).files.filter(file => file.modality === "raster");
  const [raster] = rasters;
  if (rasters.length !== 1 || raster?.fileId !== frame.fileKey ||
    (raster.rect && (raster.rect[0] || raster.rect[1] || raster.rect[2] !== width || raster.rect[3] !== height)))
    invalid("reference_not_static");

  return { png, revision, preview: {
    projectId, assetId, revisionId, fileId: frame.id, sha256: frame.sha256,
    number: revision.number, title: asset.name, origin: revision.origin, width, height,
    styleRevisionId: revision.styleRevisionId, bounds, colors: facts.colors.map(color => color.hex.toUpperCase()),
  } };
}

export async function previewReference(studio: Reader, projectId: string, assetId: string, revisionId: string) {
  return (await readReference(studio, projectId, assetId, revisionId)).preview;
}

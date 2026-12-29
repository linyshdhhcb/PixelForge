import sharp from "sharp";
import { lstat } from "node:fs/promises";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { z } from "zod";
import { ReferenceVoxelPlan } from "@/contracts/reference-voxel";
import { VOXEL_FILES, VOXEL_SLOT_BYTES, VoxelRecipe, type VoxelFileKind } from "@/contracts/voxel";
import { canonicalDigest } from "@/domain/canonical-json";
import { sha256Hex } from "@/domain/manifest/verify-files";
import { readPngInfo } from "@/lib/media/png";
import { readZip, writeZip } from "@/lib/zip";
import type { RevisionView } from "../catalog/assets";
import { assertDeliverableFile, hasBlockedMaterialLicense } from "../catalog/library";
import { HttpError } from "../http";
import { observe } from "../observability";
import type { Studio } from "../studio";
import { requireLocalVoxel } from "../voxel-access";
import { downloadMime, encodeImage, type MediaDownload } from "./image";

const kinds = Object.keys(VOXEL_FILES) as VoxelFileKind[];
const archiveFormat = "voxel-zip";
let activeArchives = 0;

function invalid(): never {
  throw new HttpError(422, "invalid_file_checksum", "The voxel delivery does not match its approved revision.");
}

function unsupported(): never {
  throw new HttpError(415, "unsupported_media", "This download format does not match the voxel file.");
}

/** The publishing step records the six digests after checking the actual model and image formats. */
export function voxelInventory(revision: RevisionView) {
  if(revision.status!=="approved")invalid();
  return validateVoxelInventory(revision);
}

/** Local geometry has no generation job. Require the frozen, project-scoped input and its exact render settings. */
type LocalRevision = Pick<RevisionView, "id" | "projectId" | "assetId" | "styleRevisionId" | "technicalReport">;
export function validReferenceVoxel(revision: LocalRevision) {
  return Boolean(verifiedReferenceRecipe(revision));
}

function verifiedReferenceRecipe(revision: LocalRevision) {
  const report = revision.technicalReport as {
    engine?: string; engineVersion?: string; referencePlan?: unknown; recipe?: unknown; recipeKey?: string;
    raster?: { sha256?: string; width?: number; height?: number; preview?: unknown };
    spec?: { production?: string; size?: number; form?: string; voxel?: { grid?: number; recipe?: string }; palette?: { colors?: string[] } };
    voxelDigests?: Record<string, string>; referenceOnly?: boolean;
  } | null;
  if (report?.engine !== "voxel" || report.engineVersion !== "3.0.0" || report.spec?.production !== "voxel-static" || report.spec.form !== "still" ||
      report.referenceOnly || hasBlockedMaterialLicense(report)) return null;
  const parsed = ReferenceVoxelPlan.safeParse(report.referencePlan);
  const recipe = VoxelRecipe.safeParse(report.recipe);
  if (!parsed.success || !recipe.success || recipe.data.version !== "voxel-recipe/3") return null;
  const { key: _key, digest, ...input } = parsed.data;
  const { source, volume } = input;
  return digest === canonicalDigest(input) && source.projectId === revision.projectId &&
    source.revisionId !== revision.id && source.assetId !== revision.assetId && source.styleRevisionId === revision.styleRevisionId &&
    volume.grid === report.spec.voxel?.grid && volume.grid === recipe.data.grid && volume.cellPx === report.spec.size &&
    report.raster?.width === volume.cellPx && report.raster.height === volume.cellPx && !report.raster.preview &&
    report.raster.sha256 === report.voxelDigests?.[VOXEL_FILES.cover.key] &&
    report.spec.voxel.recipe === recipe.data.version && report.recipeKey === canonicalDigest(recipe.data) &&
    report.voxelDigests?.[VOXEL_FILES["voxel-recipe"].key] === report.recipeKey &&
    JSON.stringify(report.spec.palette?.colors) === JSON.stringify(recipe.data.palette) ? recipe : null;
}

// Publication validates the entire candidate before the separate review decision.
export function validateVoxelInventory(revision: RevisionView) {
  const report = revision.technicalReport as {
    workspaceEdit?: {version?:number;strategy?:string;machinePassed?:boolean;sourceRevisionId?:string};
    engineVersion?: string; recipe?: unknown; voxelDigests?: Record<string, string>;
    spec?: { production?: string; size?: number; voxel?: { grid?: number }; palette?: { colors?: string[] } };
  } | null;
  const edit=report?.workspaceEdit;
  const verifiedEdit=revision.origin==="edit" && report?.engineVersion==="3.0.0" &&
    edit?.strategy==="voxel-selection" && edit.version===1 && edit.machinePassed===true &&
    !!revision.predecessorId && edit.sourceRevisionId===revision.predecessorId;
  const localRecipe = revision.origin === "local_process" ? verifiedReferenceRecipe(revision) : null;
  if (report?.spec?.production !== "voxel-static" || (report.engineVersion !== "1.0.0" && report.engineVersion !== "2.0.0" && report.engineVersion !== "3.0.0") ||
      (revision.origin !== "generation" && !verifiedEdit && !localRecipe) ||
      revision.files.length !== kinds.length ||
      Object.keys(report.voxelDigests ?? {}).length !== kinds.length) invalid();
  const size = report.spec.size;
  const recipe = localRecipe ?? VoxelRecipe.safeParse(report.recipe);
  if ((size !== 64 && size !== 128) || !recipe.success || recipe.data.grid !== report.spec.voxel?.grid ||
      recipe.data.version !== (report.engineVersion === "3.0.0" ? "voxel-recipe/3" : report.engineVersion === "2.0.0" ? "voxel-recipe/2" : "voxel-recipe/1") ||
      JSON.stringify(recipe.data.palette) !== JSON.stringify(report.spec.palette?.colors) ||
      (!localRecipe && canonicalDigest(recipe.data) !== report.voxelDigests?.[VOXEL_FILES["voxel-recipe"].key])) invalid();
  const viewRecipe = recipe.data.parts.some(part => part.ops.some(op => op.op === "views"));
  if ((report.engineVersion === "2.0.0") !== viewRecipe || (report.engineVersion==="3.0.0")!==Boolean(recipe.data.slices)) invalid();
  return kinds.map(kind => {
    const spec = VOXEL_FILES[kind];
    const file = revision.files.find(f => f.fileKey === spec.key);
    if (!file || file.role !== spec.role || file.idx !== 0 || file.mime !== spec.mime ||
        !Number.isSafeInteger(file.bytes) || file.bytes <= 0 || file.bytes > spec.maxBytes ||
        !/^[0-9a-f]{64}$/.test(file.sha256) || report.voxelDigests?.[spec.key] !== file.sha256) invalid();
    return { kind, path: spec.name, file, size, engineVersion:report.engineVersion };
  });
}

type Entry = ReturnType<typeof voxelInventory>[number];

async function readVerified(studio: Studio, { file, kind, size }: Entry) {
  const path = studio.blobs.pathFor(file.sha256);
  const stat = await lstat(path).catch(() => null);
  if (!stat) throw new HttpError(404, "not_found", "Missing voxel file.");
  if (!stat.isFile() || stat.size !== file.bytes) invalid();
  const bytes = await studio.blobs.read(file.sha256).catch(invalid);
  if (bytes.byteLength !== file.bytes || sha256Hex(bytes) !== file.sha256) invalid();
  // Bind the approved digest to the requested container type before serving it.
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (kind === "glb") {
    if (data.length < 20 || data.toString("utf8", 0, 4) !== "glTF" || data.readUInt32LE(4) !== 2 ||
        data.readUInt32LE(8) !== data.length || data.toString("utf8", 16, 20) !== "JSON") invalid();
  } else if (kind === "vox") {
    if (data.length < 20 || data.toString("utf8", 0, 4) !== "VOX " || data.readUInt32LE(4) !== 150 ||
        data.toString("utf8", 8, 12) !== "MAIN" || data.readUInt32LE(16) !== data.length - 20) invalid();
  } else if (kind === "cover" || kind === "atlas") {
    const info = readPngInfo(data);
    if (!info || info.height !== size || info.width !== size * (kind === "atlas" ? 8 : 1)) invalid();
  } else if (kind === "metadata") {
    let views;
    try { views = JSON.parse(data.toString("utf8")); } catch { invalid(); }
    if (views?.version !== "voxel-views/1" || views.size !== size || views.columns !== 8 || views.rows !== 1) invalid();
  }
  return bytes;
}

// The caller verifies project membership, the source edge and the candidate's active status before and after this read.
export async function readReferencePreview(studio: Studio, revision: RevisionView, kind: "atlas" | "glb") {
  if (revision.origin !== "local_process" || revision.status !== "candidate" || (kind !== "atlas" && kind !== "glb")) invalid();
  const entry = validateVoxelInventory(revision).find(item => item.kind === kind);
  if (!entry) invalid();
  return readVerified(studio, entry);
}

async function pack(studio: Studio, entries: Entry[]) {
  if (activeArchives >= 2) throw new HttpError(429, "rate_limited", "Retry the voxel download shortly.");
  activeArchives++;
  try {
    const files: {path:string;purpose:string;role:string;mime:string;bytes:number;sha256:string}[] = entries.map(({ path, kind, file }) => ({
      path, purpose: kind, role: file.role, mime: file.mime, bytes: file.bytes, sha256: file.sha256,
    }));

    const contents = [];
    for (const entry of entries) {
      contents.push({ path: entry.path, bytes: await readVerified(studio, entry), compress: entry.file.mime === "application/json" });
    }
    const engine = "voxel@" + entries[0]!.engineVersion;
    if (engine === "voxel@3.0.0") {
      const source=contents.find(entry=>entry.path==="recipe.json")!;
      const recipe=VoxelRecipe.parse(JSON.parse(Buffer.from(source.bytes).toString()));
      const raw=Buffer.from(recipe.slices!,"base64");
      if(raw.length%1024 || raw.length<12*1024 || raw.length>Math.min(40,recipe.grid)*1024) invalid();
      const rgba=Buffer.alloc(raw.length*4);
      const colors=recipe.palette.map(hex=>Buffer.from(hex.slice(1)+"ff","hex"));
      raw.forEach((index,i)=>{
        if(index>colors.length) invalid();
        if(index) rgba.set(colors[index-1]!,i*4);
      });
      const bytes=await sharp(rgba,{raw:{width:32,height:raw.length/32,channels:4}}).png().toBuffer();
      contents.push({path:"slices.png",bytes,compress:false});
      files.push({path:"slices.png",purpose:"slices",role:"derived",mime:"image/png",bytes:bytes.length,sha256:sha256Hex(bytes)});
    }
    const manifest=Buffer.from(JSON.stringify({version:"voxel-package/1",engine,files}));
    const zip = writeZip([{ path: "manifest.json", bytes: manifest, compress: true }, ...contents]);
    if (zip.length > VOXEL_SLOT_BYTES) invalid();
    const check = readZip(zip, { maxEntries: 8, maxEntryBytes: VOXEL_FILES.glb.maxBytes, maxTotalBytes: VOXEL_SLOT_BYTES });
    if (check.paths.length !== files.length+1 || !manifest.equals(check.read("manifest.json"))) invalid();
    for (const file of files) {
      const bytes = check.read(file.path);
      if (bytes.length !== file.bytes || sha256Hex(bytes) !== file.sha256) invalid();
    }
    return zip;
  } finally {
    activeArchives--;
  }
}

export async function sendVoxelFile(
  studio: Studio, req: FastifyRequest, reply: FastifyReply, projectId: string, fileId: string, revisionId: string,
  query?: z.output<typeof MediaDownload>,
) {
  requireLocalVoxel(req, false);
  const authorize = () => {
    const revision = assertDeliverableFile(studio.db, projectId, fileId, query?.candidate);
    if (!revision || revision.id !== revisionId) invalid();
    return voxelInventory(revision);
  };
  const entries = authorize();
  const entry = entries.find(item => item.file.id === fileId);
  if (!entry) invalid();
  const { kind, path, file } = entry;
  const raw = !query;
  const format = query?.format;
  const convert = format === "webp" || format === "jpeg" || format === "svg";
  if (raw) {
    if (kind !== "cover" && kind !== "atlas" && kind !== "metadata") unsupported();
  } else if (format === archiveFormat) {
    if (kind !== "glb") unsupported();
  } else if (convert) {
    if (kind !== "cover" && kind !== "atlas") unsupported();
  } else if (format !== path.split(".").at(-1)) unsupported();

  const data = format === archiveFormat ? await pack(studio, entries) : await readVerified(studio, entry);
  const bytes = convert && query ? await encodeImage(Buffer.from(data), format, query.background) : data;
  // Re-check approval and archive status after all asynchronous reads and conversions.
  authorize();
  const digest = format === archiveFormat || convert ? sha256Hex(bytes) : file.sha256;
  reply.headers({
    "content-type": format ? downloadMime[format] : file.mime,
    "content-length": bytes.byteLength,
    "content-security-policy": "default-src 'none'",
    "x-content-type-options": "nosniff",
    "cache-control": "private, no-store",
  });
  if (query) {
    const filename = format === archiveFormat ? "voxel.zip" : convert ? path.replace(/\.png$/, format === "jpeg" ? ".jpg" : "." + format) : path;
    reply.header("content-disposition", `attachment; filename="${filename}"`);
    observe("asset.download", { fileId, format, sha256: digest, outcome: "ok", outputBytes: bytes.byteLength });
  }
  return reply.send(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
}

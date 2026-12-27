import { animationClock } from "@/lib/media/animation-clock";
import sharp from "sharp";
import { z } from "zod";
import { tx } from "@/i18n/locales";
import { animationFitsPixelBudget, ANIMATION_PIXEL_BUDGET } from "@/lib/media/animation-budget";
import { Id, Rect } from "@/contracts/common";
import { HttpError } from "../http";
import type { Studio } from "../studio";

export const MediaDownload = z.object({
  candidate: Id.optional(),
  format: z.enum(["png", "webp", "jpeg", "svg", "json", "gif", "aseprite", "glb", "vox", "voxel-zip"]),
  name: z.string().regex(/^[a-zA-Z0-9_-]{1,160}$/).default("pixelforge-asset"),
  background: z.string().regex(/^[0-9a-fA-F]{6}$/).default("ffffff"),
});

export const downloadMime = { png: "image/png", webp: "image/webp", jpeg: "image/jpeg", svg: "image/svg+xml",
  json: "application/json", gif: "image/gif", aseprite: "application/octet-stream",
  glb: "model/gltf-binary", vox: "application/octet-stream", "voxel-zip": "application/zip" };
const pixelLimit = ANIMATION_PIXEL_BUDGET;
const svgShapeLimit = 131_072;
const animationPreview = z.object({
  kind: z.literal("animation"),
  playback: z.enum(["once", "loop"]).default("loop"),
  frames: z.array(z.object({ rect: Rect, durationMs: z.int().min(1).max(65_535).default(100) })).min(2),
});

function tooLarge() {
  return new HttpError(413, "export_too_large", tx("Imagem grande demais para conversão", "Image is too large to convert"));
}

function unsupportedAnimation() {
  return new HttpError(422, "invalid_animation_export",
    tx("A exportação GIF requer um atlas de animação com metadados válidos", "GIF export requires an animation atlas with valid metadata"));
}

export async function exportAnimationGif(studio: Studio, projectId: string, fileId: string, sha256: string): Promise<Buffer> {
  const sidecar = studio.db.get<{ sha256: string; bytes: number }>(`SELECT b.sha256, b.bytes
    FROM revision_files f JOIN revision_files m ON m.revision_id = f.revision_id AND m.project_id = f.project_id
    JOIN blobs b ON b.sha256 = m.blob_sha256
    WHERE f.id = :file AND f.project_id = :project AND f.file_key = 'prop'
    AND m.file_key = 'metadata' AND b.mime = 'application/json'`, { file: fileId, project: projectId });
  if (!sidecar || sidecar.bytes > pixelLimit || !await studio.blobs.verify(sidecar.sha256)) throw unsupportedAnimation();

  let metadata: unknown;
  try { metadata = JSON.parse(new TextDecoder().decode(await studio.blobs.read(sidecar.sha256))); }
  catch { throw unsupportedAnimation(); }
  const parsed = z.object({ preview: animationPreview }).safeParse(metadata);
  if (!parsed.success) throw unsupportedAnimation();
  const { frames, playback } = parsed.data.preview;
  const [, , width, height] = frames[0]!.rect;
  if (!animationFitsPixelBudget(width, height, frames.length)) throw tooLarge();

  const { delays: delay, shortFrame } = animationClock(frames.map(frame => frame.durationMs));
  if (!delay) throw new HttpError(422, "invalid_animation_export", tx(
    "GIF não representa o quadro " + (shortFrame + 1) + " com menos de 10 ms. Baixe o atlas PNG e os tempos JSON ou aumente a duração.",
    "GIF cannot represent frame " + (shortFrame + 1) + " under 10 ms. Download the PNG atlas and JSON timing or extend this frame."));
  const image = sharp(studio.blobs.pathFor(sha256), { limitInputPixels: false });
  const { width: atlasWidth, height: atlasHeight } = await image.metadata();
  if (!atlasWidth || !atlasHeight || atlasWidth * atlasHeight > pixelLimit) throw tooLarge();
  if (frames.some(({ rect: [x, y, w, h] }) => x < 0 || y < 0 || w !== width || h !== height ||
    x + w > atlasWidth || y + h > atlasHeight)) throw unsupportedAnimation();

  const atlas = await image.toColourspace("srgb").ensureAlpha().raw().toBuffer();
  const rowBytes = width * 4;
  const pixels = Buffer.allocUnsafe(rowBytes * height * frames.length);
  frames.forEach(({ rect: [x, y] }, index) => {
    for (let row = 0; row < height; row++) {
      const start = ((y + row) * atlasWidth + x) * 4;
      atlas.copy(pixels, (index * height + row) * rowBytes, start, start + rowBytes);
    }
  });
  return sharp(pixels, { raw: { width, height: height * frames.length, channels: 4, pageHeight: height } })
    .gif({ delay, loop: playback === "once" ? 1 : 0, keepDuplicateFrames: true, dither: 0, interPaletteMaxError: 0 })
    .toBuffer();
}

export async function encodeImage(path: string | Buffer, format: "webp" | "jpeg" | "svg", background: string): Promise<Buffer> {
  const image = sharp(path, { limitInputPixels: false });
  const { width, height } = await image.metadata();
  if (!width || !height || width * height > pixelLimit) throw tooLarge();
  if (format === "webp") return image.webp({ lossless: true, exact: true }).toBuffer();
  if (format === "jpeg") return image.flatten({ background: `#${background}` }).jpeg({ quality: 95, chromaSubsampling: "4:4:4" }).toBuffer();

  const rgba = await image.toColourspace("srgb").ensureAlpha().raw().toBuffer();
  const shapes: string[] = [];
  for (let y = 0; y < height; y++) {
    const row = y * width * 4;
    for (let x = 0; x < width;) {
      const from = x;
      const offset = row + x * 4;
      const color = rgba.readUInt32BE(offset);
      x++;
      while (x < width && rgba.readUInt32BE(row + x * 4) === color) x++;
      const alpha = color & 255;
      if (!alpha) continue;
      if (shapes.length >= svgShapeLimit) throw tooLarge();
      const fill = (color >>> 8).toString(16).padStart(6, "0");
      shapes.push(`<rect x="${from}" y="${y}" width="${x - from}" height="1" fill="#${fill}"${alpha === 255 ? "" : ` fill-opacity="${alpha / 255}"`}/>`);
    }
  }
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" shape-rendering="crispEdges">${shapes.join("")}</svg>`);
}

/** Reconstruct only validated numeric paths. Never serve arbitrary stored markup. */
export async function vectorSource(studio:Studio,project:string,file:string){
  const row=studio.db.get<{recipe:string;hash:string}>(`
    SELECT json_extract(r.technical_report_json,'$.recipe') recipe, src.blob_sha256 hash
    FROM revision_files f JOIN asset_revisions r ON f.revision_id=r.id AND r.project_id=f.project_id
    JOIN revision_files src ON src.revision_id=r.id AND src.project_id=r.project_id AND src.file_key='svg-source'
    WHERE f.id=:file AND f.project_id=:project AND f.file_key='prop'
    AND json_extract(r.technical_report_json,'$.engineVersion')='paths/1'`,{project,file});
  if(!row)return;
  const {editable}=await import("../generation/engines/vector");
  const {svg}=editable(JSON.parse(row.recipe));
  if(new Bun.CryptoHasher("sha256").update(svg).digest("hex")!==row.hash||!await studio.blobs.verify(row.hash))
    throw new HttpError(422,"invalid_file_checksum","Invalid vector source");
  return svg;
}

import sharp from "sharp";
import { z } from "zod";
import { tx } from "@/i18n/locales";
import { HttpError } from "../http";

export const MediaDownload = z.object({
  format: z.enum(["png", "webp", "jpeg", "svg", "json"]),
  name: z.string().regex(/^[a-zA-Z0-9_-]{1,160}$/).default("pixelforge-asset"),
  background: z.string().regex(/^[0-9a-fA-F]{6}$/).default("ffffff"),
});

export const downloadMime = { png: "image/png", webp: "image/webp", jpeg: "image/jpeg", svg: "image/svg+xml", json: "application/json" };
const pixelLimit = 4_194_304;
const svgShapeLimit = 131_072;

function tooLarge() {
  return new HttpError(413, "export_too_large", tx("Imagem grande demais para conversão", "Image is too large to convert"));
}

export async function encodeImage(path: string, format: "webp" | "jpeg" | "svg", background: string): Promise<Buffer> {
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

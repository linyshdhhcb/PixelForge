import sharp from "sharp";
import { pixelMetrics } from "./pixel-metrics";
import { readPngInfo } from "./png";

export interface RasterLimits { maxColors?: number; binaryAlpha?: boolean; seamless?: boolean }

export async function auditPng(bytes: Uint8Array, limits: RasterLimits = {}) {
  if (!readPngInfo(bytes)) throw new Error("invalid_png");
  const { data, info: { width, height } } = await sharp(bytes, { limitInputPixels: 16_777_216 })
    .toColourspace("srgb").ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const metrics = pixelMetrics({ data, channels: 4 });
  function different(a: number, b: number) {
    if (!data[a + 3] && !data[b + 3]) return 0;
    return Number(data.readUInt32LE(a) !== data.readUInt32LE(b));
  }
  let horizontal = 0, vertical = 0;
  for (let y = 0; y < height; y++) horizontal += different(y*width*4, ((y+1)*width-1)*4);
  for (let x = 0; x < width; x++) vertical += different(x*4, ((height-1)*width+x)*4);
  const issues: string[] = [];
  if (!metrics.visible) issues.push("empty");
  if (limits.maxColors !== undefined && metrics.distinctColors > limits.maxColors) issues.push("palette_limit");
  if (limits.binaryAlpha && metrics.partial) issues.push("partial_alpha");
  // Exact border equality is an opt-in tile contract, not a universal art-quality score.
  if (limits.seamless && (horizontal || vertical)) issues.push("edge_mismatch");
  return { width, height, ...metrics, horizontal, vertical, issues };
}

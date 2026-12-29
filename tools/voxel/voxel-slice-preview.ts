import sharp from "sharp";
import { resolve } from "node:path";
import { renderSlicePreview } from "../../src/server/generation/engines/voxel/slice-preview";

const [input, output, layerArg] = process.argv.slice(2);
const layers = Number(layerArg);
if (!input || !output || !Number.isSafeInteger(layers) || layers < 1 || layers > 128 || resolve(input) === resolve(output))
  throw new Error("Usage: bun tools/voxel/voxel-slice-preview.ts input.png output.png layers (1–128)");
const image = sharp(input, { limitInputPixels: 128 * 128 * 128, failOn: "error" });
const metadata = await image.metadata();
if (metadata.format !== "png" || (metadata.pages ?? 1) !== 1 || !metadata.width || !metadata.height ||
    metadata.width % layers || metadata.width / layers > 128 || metadata.height > 128 || metadata.width * metadata.height > 262_144)
  throw new Error("Invalid horizontal slice PNG");
const width = metadata.width / layers, depth = metadata.height;
const strip = await image.toColourspace("srgb").ensureAlpha().raw().toBuffer();
const atlas = renderSlicePreview(strip, width, depth, layers);
await sharp(atlas, { raw: { width: 128 * 8, height: 128, channels: 4 } }).png().toFile(output);

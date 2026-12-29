import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import sharp from "sharp";
import { createPly2dAsset } from "../../src/server/generation/engines/voxel/ply2d-views";

const args = process.argv.slice(2);
if (args.length !== 5) throw new Error("Usage: bun tools/voxel/ply2d-views.ts top.png side.png front.png back.png output-directory");
const [top, side, front, back, target] = args as [string, string, string, string, string];
async function view(path: string) {
  const image = sharp(path, { limitInputPixels: 128 * 128, failOn: "error" });
  const info = await image.metadata();
  if (info.format !== "png" || (info.pages ?? 1) !== 1 || !info.width || !info.height || info.width > 128 || info.height > 128)
    throw new Error("Each view must be a single PNG no larger than 128×128");
  return { width: info.width, height: info.height, data: await image.toColourspace("srgb").ensureAlpha().raw().toBuffer() };
}
const [topView, sideView, frontView, backView] = await Promise.all([top, side, front, back].map(view));
const result = await createPly2dAsset({ top: topView!, side: sideView!, front: frontView!, back: backView! });
const output = resolve(target);
await mkdir(output, { recursive: true });
for (const [name, data] of [["slices.png", result.slices], ["model.vox", result.vox], ["views.png", result.preview]] as const)
  await writeFile(join(output, name), data, { flag: "wx" });
console.log(JSON.stringify({ dimensions: result.dimensions, voxels: result.voxels, colors: result.colors, warnings: result.warnings }));

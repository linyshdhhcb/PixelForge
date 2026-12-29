import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { parseVox } from "ply2d/importers/vox";
import { createPly2dAsset } from "./ply2d-views";

function image(width: number, height: number, solid: boolean) {
  const data = new Uint8Array(width * height * 4);
  if (solid) for (let i = 0; i < data.length; i += 4) data.set([100, 160, 80, 255], i);
  return { width, height, data };
}

test("four orthographic views generate matching slices, VOX and eight preview frames", async () => {
  const asset = await createPly2dAsset({ top:image(4, 3, true), side:image(3, 5, true),
    front:image(4, 5, true), back:image(4, 5, true) });
  expect(asset.dimensions).toEqual([4, 3, 5]);
  expect(asset.voxels).toBe(60);
  expect(asset.warnings).toEqual([]);
  const decoded = parseVox(asset.vox);
  expect(decoded.w).toBe(4);
  expect(decoded.l).toBe(3);
  expect(decoded.h).toBe(5);
  expect(decoded.occCount).toBe(asset.voxels);
  const slices = await sharp(asset.slices).metadata(), preview = await sharp(asset.preview).metadata();
  expect([slices.width, slices.height]).toEqual([20, 3]);
  expect([preview.width, preview.height]).toEqual([1024, 128]);
  const strip = await sharp(asset.slices).ensureAlpha().raw().toBuffer();
  for (let z = 0; z < 5; z++) for (let y = 0; y < 3; y++) for (let x = 0; x < 4; x++) {
    const i = x + 4 * (y + 3 * z), j = (y * 20 + z * 4 + x) * 4;
    expect(decoded.occ[i]).toBe(1);
    expect([...decoded.rgb.subarray(i * 3, i * 3 + 3)]).toEqual([...strip.subarray(j, j + 3)]);
  }
}, 60000);

test("reports conflicting view dimensions rather than concealing resampling", async () => {
  const asset = await createPly2dAsset({ top:image(4, 3, true), side:image(3, 5, true),
    front:image(8, 5, true), back:image(4, 5, true) });
  expect(asset.warnings).toContain("top/front width");
});

test("rejects malformed, oversized and empty input before creating an asset", async () => {
  const a = image(2, 2, true);
  await expect(createPly2dAsset({ top:{...a, data:new Uint8Array(1)}, side:a, front:a, back:a })).rejects.toThrow();
  await expect(createPly2dAsset({ top:image(129, 1, true), side:a, front:a, back:a })).rejects.toThrow();
  const empty = image(2, 2, false);
  await expect(createPly2dAsset({ top:empty, side:a, front:a, back:a })).rejects.toThrow("Empty");
});

test("CLI generates files from PNG views and does not overwrite an existing result", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pixelforge-ply2d-"));
  try {
    const path = join(dir, "view.png"), out = join(dir, "out");
    const rgba = image(4, 4, true);
    await writeFile(path, await sharp(rgba.data, { raw: { width:4, height:4, channels:4 } }).png().toBuffer());
    const command = [process.execPath, "tools/voxel/ply2d-views.ts", path, path, path, path, out];
    const first = Bun.spawn(command, { stdout:"pipe", stderr:"pipe" });
    expect(await first.exited).toBe(0);
    const before = await readFile(join(out, "model.vox"));
    expect(before.subarray(0, 4).toString()).toBe("VOX ");
    const again = Bun.spawn(command, { stdout:"pipe", stderr:"pipe" });
    expect(await again.exited).not.toBe(0);
    expect(await readFile(join(out, "model.vox"))).toEqual(before);
  } finally {
    await rm(dir, { recursive:true, force:true });
  }
}, 60000);

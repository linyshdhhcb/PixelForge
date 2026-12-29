import { expect, test } from "bun:test";
import { decode } from "fast-png";
import type { ReferenceVolume } from "@/contracts/reference-voxel";
import { VOXEL_SLOT_BYTES, type VoxelRecipe } from "@/contracts/voxel";
import { createImage, encodePng, fillRect, setPixel } from "@/lib/media/png";
import { compileVoxels } from "./grid";
import { referenceSlices } from "./reference-slices";
import { renderVoxels } from "./render";

const volume: ReferenceVolume = { grid: 32, cellPx: 64, depth: 14, finish: "round", back: "plain" };
const blue = [28, 109, 138, 255] as const;
const red = [240, 28, 57, 255] as const;
const gold = [246, 191, 72, 255] as const;

function lantern() {
  const img = createImage(36, 36);
  fillRect(img, 2, 12, 11, 14, gold);
  fillRect(img, 3, 13, 9, 12, [177, 23, 41, 0]);
  fillRect(img, 11, 7, 18, 27, blue);
  fillRect(img, 16, 2, 8, 5, gold);
  fillRect(img, 29, 14, 5, 6, red);
  setPixel(img, 18, 22, [0, 0, 0, 255]);
  return img;
}

function rays(recipe: VoxelRecipe) {
  const slice = Buffer.from(recipe.slices!, "base64");
  return (x: number, y: number) => {
    const colors = [];
    for (let z = 0; z < 32; z++) {
      const ink = slice[y * 1024 + z * 32 + x]!;
      if (ink) colors.push(recipe.palette[ink - 1]);
    }
    return colors;
  };
}

test("the +Z projection retains the exact outline, handle opening, one-pixel details and handedness", async () => {
  const img = lantern();
  const png = encodePng(img);
  const recipe = await referenceSlices(png, volume);
  expect(recipe.palette).toHaveLength(4);
  const ray = rays(recipe);
  const geometry = compileVoxels(recipe);
  expect(geometry).toMatchObject({ components: 1, expanded: 32 });
  const spans = new Set<number>();
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
    const offset = ((33 - y) * 36 + 2 + x) * 4;
    const color = img.data[offset + 3] ? "#" + Buffer.from(img.data.subarray(offset, offset + 3)).toString("hex") : undefined;
    const column = ray(x, y);
    expect(column.at(-1)).toBe(color);
    if (color) {
      expect(column[0]).toBe("#1c6d8a");
      spans.add(column.length);
    }
  }
  expect(spans.size).toBeGreaterThan(3);
  expect(Math.max(...spans)).toBe(volume.depth);
  expect(ray(0, 15)).toHaveLength(2);
  expect(ray(4, 15)).toHaveLength(0);
  const wrapped = await referenceSlices(png, { ...volume, back: "wrap" });
  expect(rays(wrapped)(31, 16).every(c => c === "#f01c39")).toBe(true);
  expect(rays(wrapped)(16, 11).at(-1)).toBe("#000000");
  expect(compileVoxels(wrapped).occupied).toBe(geometry.occupied);
  const bevel = await referenceSlices(png, { ...volume, finish: "bevel" });
  expect(compileVoxels(bevel).occupied).not.toBe(geometry.occupied);
});

test("the actual 48-grid atlas and VOX agree on the 40-layer shape and right-hand mark", async () => {
  const img = createImage(36, 44);
  fillRect(img, 2, 2, 27, 40, blue);
  fillRect(img, 27, 15, 7, 8, red);
  const options = { ...volume, grid: 48, cellPx: 128, finish: "bevel", back: "wrap" } as const;
  const recipe = await referenceSlices(encodePng(img), options);
  const { data, expanded, occupied, components } = compileVoxels(recipe);
  expect([expanded, components]).toEqual([40, 1]);
  const { files, bytes, metadata } = await renderVoxels(recipe, 128);
  expect(bytes).toBeLessThan(VOXEL_SLOT_BYTES);
  expect(metadata).toMatchObject({ size: 128, columns: 8, coverColumn: 1 });
  expect(new Set((metadata.frames as { sha256: string }[]).map(f => f.sha256)).size).toBe(8);
  const atlas = decode(files.atlas);
  expect([atlas.width, atlas.height]).toEqual([1024, 128]);
  for (const [view, side] of [[0, 1], [4, -1]] as const) {
    let redPixels = 0, signed = 0;
    for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
      const i = (y * 1024 + 128 * view + x) * 4;
      if (atlas.data[i + 3] && atlas.data[i] === red[0]) { redPixels++; signed += x - 64; }
    }
    expect(redPixels).toBeGreaterThan(0);
    expect(Math.sign(signed)).toBe(side);
  }
  const vox = Buffer.from(files.vox);
  const xyzi = vox.indexOf("XYZI") + 12;
  const rgba = vox.indexOf("RGBA") + 12;
  expect(vox.readUInt32LE(xyzi)).toBe(occupied);
  const restored = new Uint8Array(data.length);
  for (let i = xyzi + 4; i < xyzi + 4 + occupied * 4; i += 4) {
    const x = vox[i]!, y = vox[i + 2]!, z = 47 - vox[i + 1]!;
    restored[x + 48 * (y + 48 * z)] = vox[i + 3]!;
  }
  expect(restored).toEqual(data);
  recipe.palette.forEach((hex, i) => expect(vox.toString("hex", rgba + i * 4, rgba + i * 4 + 4)).toBe(hex.slice(1) + "ff"));
  expect(data[39 + 48 * (23 + 48 * 24)]).toBe(recipe.palette.indexOf("#f01c39") + 1);
});

test("downsampling keeps an attached one-pixel shaft and rare accent with at most 12 original colours", async () => {
  const img = createImage(68, 68);
  fillRect(img, 2, 2, 64, 24, blue);
  for (let i = 0; i < 20; i++) fillRect(img, 2 + i * 2, 3, 2, 5, [18, 80 + i * 4, 115, 255]);
  fillRect(img, 31, 26, 1, 40, gold);
  setPixel(img, 55, 21, red);
  const png = encodePng(img);
  const recipe = await referenceSlices(png, volume);
  expect(await referenceSlices(png, volume)).toEqual(recipe);
  expect(recipe.palette).toHaveLength(12);
  expect(recipe.palette).toContain("#f01c39");
  const ray = rays(recipe);
  expect(ray(26, 22).at(-1)).toBe("#f01c39");
  expect(ray(14, 0)).toEqual(["#1c6d8a", "#f6bf48"]);
  const rendered = await renderVoxels(recipe, 64);
  expect(decode(rendered.files.atlas).width).toBe(512);
  expect(rendered.occupied).toBeGreaterThan(0);
});

test("refuses background-only, detached, excessively wide, malformed and out-of-range inputs", async () => {
  const refused = async (png: Uint8Array, reason: string, options: ReferenceVolume = volume) => {
    await expect(referenceSlices(png, options)).rejects.toMatchObject({ code: "validation_failed", details: { reason } });
  };
  const img = createImage(128, 64);
  await refused(encodePng(img), "reference_silhouette");
  fillRect(img, 0, 2, 126, 5, blue);
  fillRect(img, 0, 3, 9, 2, red);
  await refused(encodePng(img), "reference_flat");
  setPixel(img, 127, 3, gold);
  await refused(encodePng(img), "reference_disconnected");
  const solid = createImage(8, 8);
  fillRect(solid, 0, 0, 8, 8, blue);
  setPixel(solid, 1, 1, red);
  await refused(encodePng(solid), "reference_silhouette");
  setPixel(solid, 1, 1, [15, 80, 128, 127]);
  await refused(encodePng(solid), "reference_silhouette");
  const png = encodePng(lantern());
  await refused(png.subarray(0, 70), "reference_volume");
  for (const depth of [3, 4.5, 29]) await refused(png, "reference_volume", { ...volume, depth });
});

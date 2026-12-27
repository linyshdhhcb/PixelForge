import { expect, test } from "bun:test";
import { VOXEL_FILES, VOXEL_SLOT_BYTES, type VoxelRecipe } from "@/contracts/voxel";
import { canonicalJson } from "@/domain/canonical-json";
import { checkedRecipe, checkVoxelBytes, renderVoxels } from "./render";

const sample: VoxelRecipe = {
  version: "voxel-recipe/1", grid: 32, palette: ["#bf6432", "#ffeab4"],
  parts: [{ id: "asymmetric", ops: [
    { op: "box", min: [12,0,12], max: [19,3,19], c: 1 },
    { op: "box", min: [13,4,14], max: [18,4,19], c: 2 },
  ] }],
};

test("the six files are deterministic when restored from the portable recipe", async () => {
  const first = await renderVoxels(sample, 64);
  expect(first.occupied).toBe(292);
  expect(first.triangles).toBeGreaterThan(12);
  expect(first.bytes).toBeLessThan(VOXEL_SLOT_BYTES);
  expect(Object.keys(first.files).sort()).toEqual(Object.keys(VOXEL_FILES).sort());
  const saved = JSON.parse(Buffer.from(first.files["voxel-recipe"]).toString("utf8"));
  const replay = await renderVoxels(checkedRecipe(saved, 32, sample.palette), 64);
  expect(replay.files).toEqual(first.files);
  expect(Buffer.from(first.files.metadata).toString()).toBe(canonicalJson(first.metadata));
  expect(() => checkVoxelBytes({ ...first.files, atlas: new Uint8Array() })).toThrow();
  expect(() => checkVoxelBytes({ ...first.files, glb: new Uint8Array(VOXEL_FILES.glb.maxBytes + 1) })).toThrow();
  expect(() => checkVoxelBytes(Object.assign({ extra: first.files.glb }, first.files))).toThrow();
});

test("a cached or stale draft cannot select its own frozen settings", async () => {
  expect(() => checkedRecipe(sample, 48, sample.palette)).toThrow();
  expect(() => checkedRecipe(sample, 32, [...sample.palette].reverse())).toThrow();
  expect(() => checkedRecipe({ ...sample, version: "unknown" }, 32, sample.palette)).toThrow();
  const sameColor = ["#fffffe", "#FFFFFE"];
  expect(() => checkedRecipe({ ...sample, palette: sameColor }, 32, sameColor)).toThrow();
  await expect(renderVoxels({ ...sample, parts: [...sample.parts, { id: "floating",
    ops: [{ op: "box", min: [3,3,3], max: [5,5,5], c: 2 }] }] }, 64)).rejects.toThrow();
  await expect(renderVoxels(sample, 64, AbortSignal.abort())).rejects.toThrow();
});

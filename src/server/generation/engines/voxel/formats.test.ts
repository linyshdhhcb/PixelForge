import { expect, test } from "bun:test";
import { VOXEL_FILES, type VoxelRecipe } from "@/contracts/voxel";
import { readModels, writeModels } from "./formats";
import { compileVoxels } from "./grid";

const recipe: VoxelRecipe = {
  version: "voxel-recipe/1", grid: 32, palette: ["#ff8000", "#0800ff"],
  parts: [{ id: "base", ops: [
    { op: "box", min: [2, 0, 3], max: [2, 0, 3], c: 1 },
    { op: "box", min: [2, 1, 3], max: [2, 1, 3], c: 2 },
  ] }],
};
const { data } = compileVoxels(recipe);

test("repeatable MagicaVoxel v150 single model stores SIZE, sorted XYZI (X, N-1-Z, Y) and one-based RGBA", async () => {
  const first = await writeModels(recipe, data);
  expect(await writeModels(recipe, data)).toEqual(first);
  const vox = Buffer.from(first.vox);
  expect(vox.toString("ascii", 0, 4)).toBe("VOX ");
  expect(vox.readUInt32LE(4)).toBe(150);
  let offset = 8;
  function read(id: string, size: number, children: number) {
    expect(vox.toString("ascii", offset, offset + 4)).toBe(id);
    expect(vox.readUInt32LE(offset + 4)).toBe(size);
    expect(vox.readUInt32LE(offset + 8)).toBe(children);
    offset += 12 + size;
    return vox.subarray(offset - size, offset);
  }
  read("MAIN", 0, vox.length - 20);
  const size = read("SIZE", 12, 0);
  expect([0, 4, 8].map(i => size.readUInt32LE(i))).toEqual([32, 32, 32]);
  const cells = read("XYZI", 12, 0);
  expect(cells.readUInt32LE()).toBe(2);
  expect([...cells.subarray(4)]).toEqual([2, 28, 0, 1, 2, 28, 1, 2]);
  const rgba = read("RGBA", 1024, 0);
  expect([...rgba.subarray(0, 8)]).toEqual([255, 128, 0, 255, 8, 0, 255, 255]);
  expect(offset).toBe(vox.length);
});

test("GLB readback preserves bottom-centre origin, metres, linear colours and a single static primitive", async () => {
  const files = await writeModels(recipe, data);
  expect(files.triangles).toBe(20);
  const root = (await readModels(recipe, data, files)).getRoot();
  expect(root.listExtensionsUsed()).toHaveLength(0);
  expect(root.listTextures()).toHaveLength(0);
  expect(root.listAnimations()).toHaveLength(0);
  expect(root.listSkins()).toHaveLength(0);
  expect(root.listNodes()).toHaveLength(1);
  expect(root.listMaterials()).toHaveLength(1);
  const primitives = root.getDefaultScene()!.listChildren()[0]!.getMesh()!.listPrimitives();
  expect(primitives).toHaveLength(1);
  const primitive = primitives[0]!;
  expect(primitive.getMaterial()!.getMetallicFactor()).toBe(0);
  expect(primitive.getIndices()!.getArray()).toBeInstanceOf(Uint16Array);
  expect(primitive.getIndices()!.getCount()).toBe(60);
  const positions = primitive.getAttribute("POSITION")!;
  expect(positions.getMin([])).toEqual([-14 / 16, 0, -13 / 16]);
  expect(positions.getMax([])).toEqual([-13 / 16, 2 / 16, -12 / 16]);
  expect(primitive.getAttribute("NORMAL")!.getCount()).toBe(40);
  const rgb = primitive.getAttribute("COLOR_0")!;
  expect(rgb.getElementSize()).toBe(3);
  expect(rgb.getMax([])[1]!).toBeCloseTo(0.2158605, 6);
  expect(rgb.getMin([])[0]!).toBeCloseTo(0.0024282, 6);
});

test("48 cubed at full occupancy fits both file limits", async () => {
  const full: VoxelRecipe = {
    ...recipe, grid: 48, parts: [{ id: "box", ops: [{ op: "box", min: [0, 0, 0], max: [47, 47, 47], c: 1 }] }],
  };
  const files = await writeModels(full, compileVoxels(full).data);
  expect(files.triangles).toBe(12);
  expect(files.vox.byteLength).toBe(443_464);
  expect(files.vox.byteLength).toBeLessThan(VOXEL_FILES.vox.maxBytes);
  expect(files.glb.byteLength).toBeLessThan(VOXEL_FILES.glb.maxBytes);
});

test("reject wrong occupancy, oversize files, corrupt chunk lengths, bad coordinates, colours and swapped palettes", async () => {
  const files = await writeModels(recipe, data);
  await expect(writeModels(recipe, new Uint8Array(data.length))).rejects.toMatchObject({ details: { reason: "voxel_grid_mismatch" } });
  for (const kind of ["vox", "glb"] as const) {
    const tooLarge = new Uint8Array(VOXEL_FILES[kind].maxBytes + 1);
    await expect(readModels(recipe, data, { ...files, [kind]: tooLarge }))
      .rejects.toMatchObject({ details: { reason: `voxel_${kind}_size` } });
  }
  for (const offset of [0, 16, 48, 56, 60, 63, 80]) {
    const vox = new Uint8Array(files.vox);
    vox[offset] = 255 - vox[offset]!;
    await expect(readModels(recipe, data, { ...files, vox })).rejects.toMatchObject({ details: { reason: "voxel_vox_mismatch" } });
  }
  await expect(readModels({ ...recipe, palette: [...recipe.palette].reverse() }, data, files))
    .rejects.toMatchObject({ details: { reason: "voxel_vox_mismatch" } });
});

test("reject GLB external resources, missing triangles, changed binary payloads and trailing bytes before import", async () => {
  const files = await writeModels(recipe, data);
  const external = Buffer.from(files.glb);
  const length = external.readUInt32LE(12);
  const json = JSON.parse(external.toString("utf8", 20, 20 + length));
  delete json.asset.generator;
  json.buffers[0].uri = "other.bin";
  const payload = JSON.stringify(json);
  expect(payload.length).toBeLessThanOrEqual(length);
  external.write(payload.padEnd(length), 20);
  const changed = Buffer.from(files.glb);
  changed[changed.length - 1] = 255;
  const missing = files.glb.subarray(0, files.glb.length - 6);
  const trailing = Buffer.concat([files.glb, Buffer.alloc(4)]);
  for (const glb of [external, changed, missing, trailing]) {
    await expect(readModels(recipe, data, { ...files, glb })).rejects.toMatchObject({ details: { reason: "voxel_glb_mismatch" } });
  }
});

test("abort before encoding and during asynchronous meshing stops delivery", async () => {
  const files = await writeModels(recipe, data);
  const controller = new AbortController();
  const reading = readModels(recipe, data, files, controller.signal);
  controller.abort(new Error("cancelled"));
  await expect(reading).rejects.toThrow("cancelled");
  await expect(writeModels(recipe, data, controller.signal)).rejects.toThrow("cancelled");
});

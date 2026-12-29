// Independent VOX read-back for data downloaded from the real workflow.
import { strict as assert } from "node:assert";
import { lstat, readFile } from "node:fs/promises";
import { VOXEL_FILES, VoxelRecipe } from "@/contracts/voxel";
import { compileVoxels } from "@/server/generation/engines/voxel/grid";

export async function boundedFile(path: string, limit: number) {
  const info = await lstat(path);
  assert.ok(info.isFile() && info.size > 0 && info.size <= limit, "Expected a bounded regular file");
  return readFile(path);
}

export function verifyVox(recipe: VoxelRecipe, vox: Buffer) {
  const { data, occupied, components } = compileVoxels(recipe), n = recipe.grid;
  assert.equal(components, 1);
  assert.ok(vox.length <= VOXEL_FILES.vox.maxBytes);
  assert.equal(vox.subarray(0, 4).toString(), "VOX ");
  assert.equal(vox.readUInt32LE(4), 150);
  let offset = 8;
  function chunk(name: string, length: number) {
    assert.equal(vox.toString("ascii", offset, offset + 4), name);
    assert.equal(vox.readUInt32LE(offset + 4), length);
    assert.equal(vox.readUInt32LE(offset + 8), name === "MAIN" ? vox.length - 20 : 0);
    offset += 12;
    assert.ok(offset + length <= vox.length);
    offset += length;
    return vox.subarray(offset - length, offset);
  }
  chunk("MAIN", 0);
  const size = chunk("SIZE", 12);
  for (const i of [0, 4, 8]) assert.equal(size.readUInt32LE(i), n);
  const xyzi = chunk("XYZI", 4 + occupied * 4), rgba = chunk("RGBA", 1024);
  assert.equal(offset, vox.length);
  assert.equal(xyzi.readUInt32LE(0), occupied);
  const actual = new Uint8Array(n ** 3), used = new Set<number>();
  for (let i = 4; i < xyzi.length; i += 4) {
    const x = xyzi[i]!, depth = n - 1 - xyzi[i+1]!, height = xyzi[i+2]!, color = xyzi[i+3]!;
    assert.ok(x < n && depth >= 0 && depth < n && height < n && color > 0 && color <= recipe.palette.length);
    const index = x + n * (height + n * depth);
    assert.equal(actual[index], 0, "Duplicate cell");
    actual[index] = color;
    used.add(color);
  }
  assert.ok(actual.every((color,index) => color === data[index]), "VOX cells differ from the frozen recipe");
  for (const [i,hex] of recipe.palette.entries())
    assert.equal(rgba.subarray(i*4,i*4+4).toString("hex"), hex.slice(1).toLowerCase()+"ff");
  return { verified:true, cells:occupied, usedColors:used.size, palette:recipe.palette };
}

export async function verifyFolder(folder: string) {
  const recipe = VoxelRecipe.parse(JSON.parse((await boundedFile(folder + "/recipe.json", VOXEL_FILES["voxel-recipe"].maxBytes)).toString("utf8")));
  return verifyVox(recipe, await boundedFile(folder + "/model.vox", VOXEL_FILES.vox.maxBytes));
}

if (import.meta.main) for (const folder of process.argv.slice(2)) {
  const { cells, palette } = await verifyFolder(folder);
  console.log(folder, "verified cells", cells, "palette", palette.length);
}

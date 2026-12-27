// Offline interoperability suite. Requires local unmodified accepted pilot outputs.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { VOXEL_FILES, type VoxelFileKind } from "@/contracts/voxel";
import { checkedRecipe, renderVoxels } from "@/server/generation/engines/voxel/render";
import { palette } from "./cases";

const root = "artifacts/qa/voxel";
const accepted = ["1", "2-r", "3", "4-r", "5-r", "6-r", "8-r", "10-r"];
const report = [];
for (const trial of accepted) {
  const id = "A" + parseInt(trial, 10);
  const path = root + "/engine/" + id;
  const small = parseInt(trial, 10) <= 6;
  const result = JSON.parse(await readFile(root + "/pilot/A" + trial + ".json", "utf8"));
  const recipe = checkedRecipe(result.recipe, small ? 32 : 48, palette);
  const start = performance.now();
  const { files, bytes, triangles, occupied } = await renderVoxels(recipe, small ? 64 : 128);
  const ms = Math.round(performance.now() - start);
  await mkdir(path, { recursive: true });
  const repeat = await renderVoxels(recipe, small ? 64 : 128);
  const digests: Record<string,string> = {};
  for (const kind of Object.keys(VOXEL_FILES) as VoxelFileKind[]) {
    const name = VOXEL_FILES[kind].name;
    const hash = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
    assert.equal(hash(files[kind]), hash(repeat.files[kind]), id + "/" + name);
    digests[name] = hash(files[kind]);
    await writeFile(path + "/" + name, files[kind]);
  }
  report.push({ id, bytes, triangles, occupied, ms, digests });
  console.log(id, bytes, triangles, occupied, ms);
}
await writeFile(root + "/engine/report.json", JSON.stringify(report, null, 2));

// Produce a real checked six-file set for Playwright using A1, with no model, key, database, or network.
import { createHash } from "node:crypto";
import { VOXEL_FILES, VoxelRecipe, type VoxelFileKind } from "@/contracts/voxel";
import { renderVoxels } from "@/server/generation/engines/voxel/render";
import draft from "./chest.fixture.json";

const recipe = process.argv.includes("--sections") ? VoxelRecipe.parse({
  version:"voxel-recipe/3",grid:32,parts:[],palette:draft.palette,
  slices:Buffer.from(Array.from({length:16*1024},(_,i)=>Math.abs(i%32-16)<11 && Math.abs((i>>5)%32-16)<8 ? 1+(i>>12)%2:0)).toString("base64"),
}) : VoxelRecipe.parse(draft);
const { files } = await renderVoxels(recipe, 64);
const result = (Object.keys(VOXEL_FILES) as VoxelFileKind[]).map(kind => {
  const {key, role, mime} = VOXEL_FILES[kind];
  const sha256 = createHash("sha256").update(files[kind]).digest("hex");
  return { id: "fil_" + kind, idx:0, fileKey:key, role, mime, bytes: files[kind].length, sha256,
    metadata: kind === "atlas" ? {width:512,height:64} : kind === "cover" ? {width:64,height:64} : {format:kind},
    data: Buffer.from(files[kind]).toString("base64") };
});
console.log(JSON.stringify(result));

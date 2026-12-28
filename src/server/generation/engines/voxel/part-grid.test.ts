import { expect, spyOn, test } from "bun:test";
import * as pi from "@/agent/pi-session";
import { VOXEL_LIMITS, type SharedPart, type VoxelRecipe } from "@/contracts/voxel";
import { compileVoxels } from "./grid";
import { projectParts } from "./part-grid";
import { planParts } from "./shared-parts";

const palette = ["#123456", "#abcdef"];
const full: SharedPart = { name:"solid", shape:"box", bounds:[0,0,0,31,31,31], color:1 };
const stamp: SharedPart = { name:"ink", shape:"front", bounds:[0,0,0,31,31,0], color:1 };

function recipe(layers: SharedPart[], views: ReturnType<typeof projectParts>["views"]): VoxelRecipe {
  return { version:"voxel-recipe/2", grid:48, palette, parts:[{id:"test", ops:[{op:"views", layers, ...views}]}] };
}

test("rejects oversized layer scans in both projection and frozen playback", () => {
  const {views} = projectParts([full],48,2);
  const within = Math.floor(VOXEL_LIMITS.scanned / 48 ** 3);
  const layers = Array<SharedPart>(within).fill(full);
  expect(compileVoxels(recipe(layers,views)).scanned).toBe(within * 48 ** 3);
  layers.push(full);
  for (const project of [() => projectParts(layers,48,2), () => compileVoxels(recipe(layers,views))]) {
    expect(project).toThrow(expect.objectContaining({details:{reason:"voxel_scan_limit"}}));
  }
});

test("counts stamp ray probes, scaled solids and clipped beam boxes without charging whole grids", () => {
  const early = [full,...Array<SharedPart>(63).fill(stamp)];
  const {views} = projectParts(early,48,2);
  expect(compileVoxels(recipe(early,views)).scanned).toBe(48 ** 3 + 63 * 48 ** 2);
  const late = [{...full,bounds:[0,0,0,31,31,0]},...Array<SharedPart>(37).fill(stamp)];
  expect(() => projectParts(late,48,2)).toThrow(expect.objectContaining({details:{reason:"voxel_scan_limit"}}));
  const point = {...full,bounds:[0,0,0,0,0,0]};
  const tiny: SharedPart[] = [...Array<SharedPart>(63).fill(point),{...point,shape:"beam"}];
  const projected = projectParts(tiny,48,2);
  expect(compileVoxels(recipe(tiny,projected.views)).scanned).toBe(64 * 2 ** 3);
});

test("grounding translates layer ownership with the cells and clears vacated slices", () => {
  const layers: SharedPart[] = [
    {...full,bounds:[0,5,0,3,6,31]},
    {...stamp,bounds:[0,6,0,3,6,31],color:2},
  ];
  for (const grid of [32,48] as const) {
    const {data,owner} = projectParts(layers,grid,2,palette);
    expect(owner[0]).toBe(1);
    expect(owner.includes(2)).toBe(true);
    expect(owner).toEqual(data);
    const legacy = projectParts(layers,grid,2);
    expect(legacy.owner[0]).toBe(0);
    expect(legacy.owner).toEqual(legacy.data);
  }
});

test("the planner can resubmit a stage that exceeds the combined scan budget", async () => {
  const model = {id:"offline",fingerprint:"a".repeat(64)};
  // At grid 48 each front ray must probe 47 cells before reaching the rear wall.
  const wall = {...full,bounds:[0,0,0,31,31,0],material:"matte"};
  const heavy = Array.from({length:13}, () => ({...stamp,material:"ink"}));
  let stage = 0;
  const planner = spyOn(pi,"runPlanner").mockImplementation(async input => {
    stage++;
    if (stage===1) {
      const roof={...wall,shape:"gable",bounds:[2,10,2,29,23,28]};
      const slab={...wall,bounds:[2,22,2,29,24,28]};
      const blocked=input.schema.safeParse({parts:[roof,slab]});
      expect(blocked.error?.issues[0]?.message).toContain("pitched roof");
      expect(input.schema.safeParse({parts:[roof,{...slab,bounds:[15,22,2,16,24,28]}]}).success).toBe(true);
    }
    if (stage>=3) expect(input.schema.safeParse({parts:[wall]}).success).toBe(false);
    if (stage===3) {
      const denied = input.schema.safeParse({parts:heavy});
      expect(denied.error?.issues[0]).toMatchObject({path:["parts"],message:expect.stringContaining("scan budget")});
    }
    const parts = stage===1 ? [wall,...heavy.slice(1)] : stage===2 ? heavy :
      stage===3 ? heavy.slice(0,1) : [{...stamp,shape:"back",material:"ink"}];
    return {value:input.schema.parse({parts}),model,draftsReviewed:0};
  });
  try {
    const result = await planParts({
      key:"box",name:"Box",profile:"prop",production:"voxel-static",form:"still",description:"Box",size:64,
      palette:{policy:"strict",colors:palette},variant:{key:"default",label:"Box"},
      voxel:{grid:48,camera:"voxel-camera/1",cellsPerMeter:16,recipe:"voxel-recipe/2",mesh:"voxel-mesh/1"},
    },{dataDir:"",locale:"en",signal:new AbortController().signal,dependencies:[]});
    expect(result).toHaveLength(28);
  } finally {
    planner.mockRestore();
  }
});

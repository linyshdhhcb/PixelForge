import { test, expect } from "bun:test";
import { reviewAtlas } from "./section-agent";
import { drawSections } from "./sections";
import { renderVoxels } from "./render";
import { compileVoxels } from "./grid";

const palette=["#132742","#eab242","#fffeca"];
const draw=(code:string)=>drawSections({height:12,code:"def section(z):\n    "+code},32,palette);
test("horizontal sections preserve holes and colors in both model formats",async()=>{
  const {recipe,data}=await draw("oval(7,7,18,18,0)\n    fill(12,12,8,8,-1)\n    row(15,8,[1,2])");
  expect(data[15+32*(11+32*8)]).toBe(2);
  expect(data[15+32*(11+32*15)]).toBe(0);
  const output=await renderVoxels(recipe,64);
  expect(output.metadata.finish).toBe("ply2d/1");
  const unlined=await renderVoxels({...recipe,outline:false},64);
  expect(unlined.metadata.finish).toBe("ply2d/1-no-rim");
  expect(unlined.files.vox).toEqual(output.files.vox);
  expect(unlined.files.atlas).not.toEqual(output.files.atlas);
  const review=await reviewAtlas(output.files.atlas,palette,recipe.slices!);
  expect(review.feedback.match(/°/g)).toHaveLength(8);
  expect(review.feedback).not.toContain("undefined");
  expect(review.score).toBeGreaterThan(0);
  expect(()=>compileVoxels({...recipe,version:"voxel-recipe/1"})).toThrow();
  expect(()=>compileVoxels({...recipe,slices:recipe.slices+"!"})).toThrow();
});
test("preserve drawing coordinates for detached feedback and honor cancellation",async()=>{
  const model=await draw("fill(8,8,8,8,0)\n    if z==3: px(22,17,2)");
  expect("detached" in model && model.detached).toEqual([{x:22,y:17,z:3,count:1}]);
  await expect(drawSections({height:12,code:"def section(z): pass"},32,palette,AbortSignal.abort())).rejects.toThrow();
});
test("reject imports, invalid indices and empty planes",async()=>{
  for (const code of ["import os","layer()","px(3,3,9)","pass","while True: pass"]) await expect(draw(code)).rejects.toThrow();
});

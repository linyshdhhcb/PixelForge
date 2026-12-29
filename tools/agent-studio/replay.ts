import { checkedRecipe, renderVoxels } from "../../src/server/generation/engines/voxel/render";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";

for (const name of ["cottage","roadster","fighter"]) {
  const file = (key:string) => readFileSync(".pixelforge/studio-ref/"+name+"/"+key);
  const input = JSON.parse(file("recipe.json").toString());
  assert.throws(()=>checkedRecipe(input,input.grid,[]));
  const recipe = checkedRecipe(input,input.grid,input.palette);
  const {files,occupied} = await renderVoxels(recipe,128);
  for(const [key,path] of Object.entries({cover:"cover.png",atlas:"views.png",metadata:"views.json",vox:"model.vox",glb:"model.glb","voxel-recipe":"recipe.json"})){
    assert.ok(file(path).equals(files[key as keyof typeof files]), name+" "+path);
  }
  console.log(name,recipe.version,occupied,"OK");
}

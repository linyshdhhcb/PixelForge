import type { VoxelRecipe } from "@/contracts/voxel";
import type { AssetSpec } from "@/contracts/asset-plan";
import { DomainFailure } from "@/server/errors";
import { planParts, projectParts } from "./shared-parts";
import type { PrepareContext } from "../engine-sdk";

import { decodeFourViewSheet } from "./four-view-sheet";
import { compileVoxels } from "./grid";

/** Turn a single generated 2×2 orthographic sheet into a frozen, bounded recipe. */
export async function recipeFromFourViewSheet(sheet: Uint8Array, grid:32 | 48, palette:string[]): Promise<VoxelRecipe> {
  let views;
  try { views = await decodeFourViewSheet(sheet, "grid", grid, "registered"); }
  catch (error) {
    const issues = new Map([["A view is empty","empty"], ["A view is clipped","clipped"],
      ["A view is clipped at the sheet edge","clipped"], ["View background must be transparent or uniformly light","background"]]);
    const issue = error instanceof Error ? issues.get(error.message) ?? "invalid" : "invalid";
    throw new DomainFailure("validation_failed", "The generated four-view sheet is empty, clipped or has an unsuitable background.", { reason:"voxel_view_sheet", issue });
  }
  const colors = palette.map(hex => [1,3,5].map(i => parseInt(hex.slice(i, i + 2), 16)));
  if (colors.length < 2 || colors.length > 12 || colors.some(c => c.some(v => !Number.isFinite(v))))
    throw new DomainFailure("validation_failed", "Invalid voxel palette.");
  function indexView(data: Uint8Array | Uint8ClampedArray) {
    const out = Buffer.alloc(grid * grid);
    for (let i = 0; i < out.length; i++) {
      if (data[i * 4 + 3]! < 128) continue;
      let best = 0, min = Infinity;
      for (let c = 0; c < colors.length; c++) {
        const distance = colors[c]!.reduce((sum, channel, j) => sum + (channel - data[i * 4 + j]!) ** 2, 0);
        if (distance < min) { min = distance; best = c; }
      }
      out[i] = best + 1;
    }
    return out.toString("base64");
  }
  // The front and rear have the same orthographic silhouette. Keep rear
  // markings only inside that silhouette and extend nearby rear material.
  const front = Buffer.from(indexView(views.front.data), "base64");
  const back = Buffer.from(indexView(views.back.data), "base64");
  const rear = Buffer.alloc(grid * grid);
  for (let y = 0; y < grid; y++) for (let x = 0; x < grid; x++) {
    const i = y * grid + x, j = y * grid + grid - 1 - x;
    if (!front[j]) continue;
    rear[i] = back[i] || front[j]!;
    if (!back[i]) for (let d = 1; d < grid; d++) {
      const neighbor = (x >= d && back[i-d]) || (x+d < grid && back[i+d]);
      if (neighbor) { rear[i] = neighbor; break; }
    }
  }
  const result: VoxelRecipe = { version:"voxel-recipe/2", grid, palette, parts:[{id:"four-views", ops:[{
    op:"views", surface:"orthographic/3", top:indexView(views.top.data), side:indexView(views.side.data),
    front:front.toString("base64"), back:rear.toString("base64"),
  }] }] };
  const model = compileVoxels(result);
  if (model.components !== 1) throw new DomainFailure("validation_failed", "The four views produce disconnected geometry.", {reason:"voxel_detached"});
  return result;
}

export async function designFourViews(spec: AssetSpec, context: PrepareContext) {
  if (!spec.voxel) throw new DomainFailure("validation_failed","Missing voxel dimensions");
  const grid = spec.voxel.grid, palette = spec.palette.colors;
  const layers = await planParts(spec,context);
  const {views} = projectParts(layers,grid,palette.length,palette,true);
  const outline = spec.styleGuide?.outline;
  const finish = outline && (outline.policy==="none" || !outline.widthPx) ? "material/1-no-rim" : "material/1";
  const recipe:VoxelRecipe = {version:"voxel-recipe/2",grid,palette,parts:[{id:"shared",ops:[{op:"views",mapping:"aligned/1",finish,layers,...views}]}]};
  if (compileVoxels(recipe).components !== 1) throw new DomainFailure("validation_failed","Disconnected parts",{reason:"voxel_detached"});
  return recipe;
}

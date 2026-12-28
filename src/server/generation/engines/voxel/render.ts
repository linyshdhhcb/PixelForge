import { VOXEL_FILES, VOXEL_SLOT_BYTES, type VoxelFileKind, VoxelRecipe } from "@/contracts/voxel";
import { canonicalJson } from "@/domain/canonical-json";
import { DomainFailure } from "@/server/errors";
import { bakeSections, bakeViews, inspectViews } from "./bake";
import { readModels, writeModels } from "./formats";
import { compileVoxels } from "./grid";

export type VoxelFiles = Record<VoxelFileKind, Uint8Array>;

function invalid(reason: string): never {
  throw new DomainFailure("validation_failed", "Invalid static voxel output", { reason });
}

export function checkVoxelBytes(files: VoxelFiles) {
  const kinds = Object.keys(VOXEL_FILES) as VoxelFileKind[];
  if (Object.keys(files).length !== kinds.length) invalid("voxel_file_set");
  let bytes = 0;
  for (const kind of kinds) {
    const data = files[kind];
    if (!(data instanceof Uint8Array) || data.byteLength === 0 || data.byteLength > VOXEL_FILES[kind].maxBytes)
      invalid("voxel_file_size");
    bytes += data.byteLength;
  }
  if (bytes > VOXEL_SLOT_BYTES) invalid("voxel_slot_size");
  return bytes;
}

/** Never trust a checkpoint to select its own resolution, palette or engine. */
export function checkedRecipe(input: unknown, grid: 32 | 48, palette: readonly string[], version?: VoxelRecipe["version"]) {
  const parsed = VoxelRecipe.safeParse(input);
  if (!parsed.success || parsed.data.grid !== grid || (version && parsed.data.version !== version) || canonicalJson(parsed.data.palette) !== canonicalJson(palette) ||
      new Set(palette.map(hex => hex.toLowerCase())).size !== palette.length) invalid("voxel_recipe_mismatch");
  return parsed.data;
}

/** The same grid drives both encoders. Slice previews use the same verified indices as the model encoders. */
export async function renderVoxels(recipe: VoxelRecipe, size: 64 | 128, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (size !== 64 && size !== 128) invalid("voxel_cell_size");
  const grid = compileVoxels(recipe);
  if (grid.components !== 1) invalid("voxel_detached");
  if (new Set(recipe.palette.map(hex => hex.toLowerCase())).size !== recipe.palette.length) invalid("voxel_colors");
  signal?.throwIfAborted();
  const { glb, vox, triangles } = await writeModels(recipe, grid.data, signal);
  const doc = await readModels(recipe, grid.data, { glb, vox }, signal);
  signal?.throwIfAborted();
  const op=recipe.parts[0]?.ops[0];
  const views = recipe.slices ? await bakeSections(recipe,size,signal) : await bakeViews(doc, recipe.palette, size, signal, op?.op==="views" ? op.finish : undefined);
  await inspectViews(views, recipe.palette, size, signal);
  signal?.throwIfAborted();
  const files: VoxelFiles = {
    cover: views.cover, atlas: views.atlas, metadata: Buffer.from(canonicalJson(views.metadata)),
    glb, vox, "voxel-recipe": Buffer.from(canonicalJson(recipe)),
  };
  const bytes = checkVoxelBytes(files);
  return { files, metadata: views.metadata, bytes, triangles, occupied: grid.occupied };
}

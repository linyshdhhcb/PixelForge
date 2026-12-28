import { z } from "zod";
import { HexColor } from "./common";

export const VOXEL_LIMITS = {
  parts: 24, operations: 128, copies: 32, expanded: 4096, scanned: 4_000_000, recipeBytes: 64 * 1024,
} as const;

const point = z.array(z.int().min(0).max(47)).length(3);
const bounds = { min: point, max: point };
const paint = { ...bounds, c: z.int().min(1).max(12) };
const shapes = [
  z.strictObject({ op: z.literal("box"), ...paint }),
  z.strictObject({ op: z.literal("ellipsoid"), ...paint }),
  z.strictObject({ op: z.literal("erase"), ...bounds }),
] as const;
// A transform can only contain one primitive. Recursive transforms are not a valid tool input.
const shape = z.discriminatedUnion("op", shapes);
export const SharedPart = z.strictObject({
  target:z.int().min(1).max(63).optional(),
  mask:z.array(z.string().regex(/^[.#]{1,32}$/)).min(1).max(32).optional(),
  name:z.string().min(1).max(40),
  shape:z.enum(["box","round","gable","taper","bevel","column","dome","arch","blade","cone",
    "beam","handle","bowl","ring","vault","frustum","fanLeft","fanRight","cut","front","back","left","right","top"]),
  material:z.enum(["wood","metal","glass","leaf","tile","stone","cloth","matte","ink"]).optional(),
  bounds:z.array(z.int().min(0).max(31)).length(6), color:z.int().min(1).max(12)
});
export type SharedPart = z.infer<typeof SharedPart>;
const operation = z.discriminatedUnion("op", [
  ...shapes,
  z.strictObject({ op: z.literal("views"), top: z.string().max(3072), side: z.string().max(3072),
    front: z.string().max(3072), back: z.string().max(3072), mapping:z.literal("aligned/1").optional(), finish:z.enum(["material/1","material/1-no-rim"]).optional(), layers:z.array(SharedPart).min(1).max(64).optional(), surface: z.enum(["orthographic/1", "orthographic/2", "orthographic/3"]).optional() }),
  z.strictObject({ op: z.literal("repeat"), count: z.int().min(1).max(VOXEL_LIMITS.copies),
    step: z.array(z.int().min(-47).max(47)).length(3), shape }),
  z.strictObject({ op: z.literal("mirror"), axis: z.enum(["x", "y", "z"]), shape }),
]);
const part = z.strictObject({
  id: z.string().min(1).max(48).regex(/^[A-Za-z0-9_.\u4e00-\u9fff-]+$/),
  ops: z.array(operation).min(1).max(VOXEL_LIMITS.operations),
});

/** The agent only owns geometry. Grid size, version and palette come from the frozen specification. */
export const VoxelDraft = z.strictObject({ parts: z.array(part).min(1).max(VOXEL_LIMITS.parts) });
export type VoxelDraft = z.infer<typeof VoxelDraft>;
export const VoxelRecipe = VoxelDraft.extend({
  parts: z.array(part).max(VOXEL_LIMITS.parts),
  slices: z.string().max(54616).optional(),
  outline: z.literal(false).optional(),
  version: z.enum(["voxel-recipe/1", "voxel-recipe/2", "voxel-recipe/3"]),
  grid: z.union([z.literal(32), z.literal(48)]),
  palette: z.array(HexColor).min(2).max(12),
}).refine(value => value.version === "voxel-recipe/3"
  ? !!value.slices && !value.parts.length
  : value.parts.length > 0 && value.slices === undefined && value.outline === undefined,
  "Voxel inputs must match their recipe version");
export type VoxelRecipe = z.infer<typeof VoxelRecipe>;

export const VOXEL_SLOT_BYTES = 4 * 1024 * 1024;
export const VOXEL_FILES = {
  cover: { key: "prop", role: "normalized", name: "cover.png", mime: "image/png", maxBytes: 96 * 1024 },
  atlas: { key: "atlas", role: "atlas", name: "views.png", mime: "image/png", maxBytes: 576 * 1024 },
  metadata: { key: "metadata", role: "metadata", name: "views.json", mime: "application/json", maxBytes: 32 * 1024 },
  vox: { key: "vox-source", role: "editable-source", name: "model.vox", mime: "application/octet-stream", maxBytes: 448 * 1024 },
  glb: { key: "glb-model", role: "runtime-model", name: "model.glb", mime: "model/gltf-binary", maxBytes: 2560 * 1024 },
  "voxel-recipe": { key: "voxel-recipe", role: "recipe", name: "recipe.json", mime: "application/json", maxBytes: VOXEL_LIMITS.recipeBytes },
} as const;
export type VoxelFileKind = keyof typeof VOXEL_FILES;
export const VOXEL_MODEL_FORMATS = ["vox", "glb", "voxel-recipe"] as const;
export type VoxelModelFormat = typeof VOXEL_MODEL_FORMATS[number];

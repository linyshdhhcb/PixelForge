import { z } from "zod";
import { Id, Sha256Hex } from "./common";

export const RecipeSelection = z.strictObject({ revisionId: Id });
export const RecipeImport = z.strictObject({
  archive: z
    .string()
    .max(960000)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/),
});
const dimension = z.int().min(1).max(4096);
const key = z.string().regex(/^r[0-9]{1,2}$/);
const coord = z.int().min(0).max(4095);
const frame = z.strictObject({
  rect: z.tuple([coord, coord, dimension, dimension]),
  durationMs: z.int().positive().max(60000),
});
export const RecipeItem = z.strictObject({
  key,
  name: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .regex(/^[\p{L}\p{N}\p{M} ·•+《》、（）()_.—-]+$/u),
  origin: z.string().regex(/^[a-zA-Z0-9./+_-]{1,90}$/),
  width: dimension,
  height: dimension,
  frames: z.array(frame).max(512),
  playback: z.enum(["loop", "once", "still"]),
  source: Sha256Hex,
  pixels: Sha256Hex,
  preview: Sha256Hex,
  runs: Sha256Hex,
  colors: z
    .array(z.string().regex(/^#[a-f0-9]{8}$/))
    .min(1)
    .max(256),
  dependencies: z.array(z.strictObject({ key, pixels: Sha256Hex })).max(31),
});
export const RecipeManifest = z.strictObject({
  version: z.literal("pixelforge-recipe/1"),
  engine: z.literal("indexed-rgba/1"),
  license: z.literal("MIT"),
  style: z.literal("pixel-art/nearest"),
  root: key,
  items: z.array(RecipeItem).min(1).max(32),
});
export type RecipeManifest = z.infer<typeof RecipeManifest>;
export type RecipeItem = z.infer<typeof RecipeItem>;
export type RecipeInfo = {
  manifest: RecipeManifest;
  digest: string;
  brief: string;
  replay: "offline";
  native: boolean;
};
export type ImportResult = { projectId: string; created: boolean; digest: string };
export type DraftView = { draftId: string; request: string; revisionId: string; projectId: string };

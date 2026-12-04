import { z } from "zod";

const cell = z.tuple([z.int().min(0).max(19), z.int().min(0).max(17)]);
export const FarmLayout = z.strictObject({
  columns: z.int().min(12).max(20).default(14),
  rows: z.int().min(10).max(18).default(12),
  waterSide: z.enum(["east", "west"]).default("east"),
  attempts: z.int().min(1).max(10).default(5),
  entrance: cell.optional(),
  cottage: cell.optional(),
  pins: z.array(z.strictObject({ cell, terrain: z.enum(["land", "water"]) })).max(32).default([]),
  blocked: z.array(cell).max(40).default([]),
  repair: z.tuple([z.int().min(0).max(19), z.int().min(0).max(17), z.int().min(1).max(10), z.int().min(1).max(10)]).optional(),
});
export type FarmLayout = z.infer<typeof FarmLayout>;

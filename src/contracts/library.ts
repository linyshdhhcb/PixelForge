import { z } from "zod";
import { AssetFamily, Id } from "./common";

export const LibrarySearch = z.strictObject({
  deliverySet: Id.optional(),
  q: z.string().trim().max(120).default(""),
  family: AssetFamily.optional(),
  tag: z.string().trim().min(1).max(48).optional(),
  form: z.enum(["still", "clip", "tile", "layout"]).optional(),
  motion: z.enum(["static", "animated"]).optional(),
  status: z.enum(["candidate", "approved", "rejected", "empty"]).optional(),
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  limit: z.coerce.number().int().min(1).max(60).default(20),
});

export const CatalogSearch = LibrarySearch.extend({
  projectId: Id.optional(),
  groupSkills: z.literal("1").optional(),
});

export const RepairInput = z.strictObject({
  slotIds: z.array(Id).min(1).max(24),
  acknowledgePossibleCharge: z.boolean().default(false),
});

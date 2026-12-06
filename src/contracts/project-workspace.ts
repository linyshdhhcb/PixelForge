import { z } from "zod";
import { HexColor, Id, Sha256Hex } from "./common";

export const WorkspaceSelection = z.strictObject({
  planId: Id, digest: Sha256Hex, slotIds: z.array(Id).min(1).max(384),
});
export const BatchSelection = z.strictObject({
  selections: z.array(WorkspaceSelection).min(1).max(16),
});
export const BatchConfirmation = z.strictObject({
  digest: Sha256Hex,
});
export const WorkspaceRecovery = z.strictObject({
  acknowledgePossibleCharge: z.boolean().default(false),
});

const PixelRange = z.strictObject({
  x: z.int().min(0).max(1023), y: z.int().min(0).max(1023),
  width: z.int().min(1).max(1024), height: z.int().min(1).max(1024),
});
export const RevisionPlanInput = z.strictObject({
  sourceRevisionId: Id,
  instruction: z.string().trim().min(3).max(1000),
  protect: z.string().trim().max(400).default(""),
  targetColor: HexColor.optional(),
  region: PixelRange.optional(),
  frames: z.tuple([z.int().positive(), z.int().positive()]).optional(),
});
export type RevisionPlanInput = z.infer<typeof RevisionPlanInput>;

export const WorkspaceQuery = z.object({ batchId: Id.optional(), planId: Id.optional(), runId: Id.optional() });

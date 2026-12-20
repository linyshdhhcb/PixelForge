import { z } from "zod";
import { HexColor, Id, Sha256Hex } from "./common";
import { PROJECT_VARIANT_LIMIT } from "./asset-plan";

export const WorkspaceSelection = z.strictObject({
  planId: Id, digest: Sha256Hex, slotIds: z.array(Id).min(1).max(PROJECT_VARIANT_LIMIT),
});
export const BatchSelection = z.strictObject({
  selections: z.array(WorkspaceSelection).min(1).max(16),
  entireProject: z.boolean().optional(),
});
export const BatchConfirmation = z.strictObject({
  digest: Sha256Hex,
});
export const WorkspaceRecovery = z.strictObject({
  jobIds: z.array(Id).min(1).max(PROJECT_VARIANT_LIMIT).optional(),
  acknowledgePossibleCharge: z.boolean().default(false),
  additionalModelRuns: z.int().min(0).max(PROJECT_VARIANT_LIMIT * 24).optional(),
});
export type RetryBudget = { unfinished: number; spent: number; limit: number; additional: number };

const PixelRange = z.strictObject({
  x: z.int().min(0).max(1023), y: z.int().min(0).max(1023),
  width: z.int().min(1).max(1024), height: z.int().min(1).max(1024),
});
export const RevisionPlanInput = z.strictObject({
  sourceRevisionId: Id,
  edit: z.strictObject({
    version: z.literal("parts/1"), expectedActiveRevisionId: Id,
    lockedParts: z.array(z.string().min(1).max(24)).max(10).default([]),
  }).optional(),
  instruction: z.string().trim().min(3).max(1000),
  protect: z.string().trim().max(400).default(""),
  targetColor: HexColor.optional(),
  region: PixelRange.optional(),
  frames: z.tuple([z.int().positive(), z.int().positive()]).optional(),
});
export type RevisionPlanInput = z.infer<typeof RevisionPlanInput>;

export const WorkspaceQuery = z.object({ history: z.literal("1").optional(), batchId: Id.optional(), planId: Id.optional(), runId: Id.optional() });

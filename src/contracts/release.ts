import { z } from "zod";
import { PlanBriefFields } from "./asset-plan";

export const MAX_RELEASE_ITEMS = 3000;
export const MAX_RELEASE_REQUEST_BYTES = 3 * 1024 * 1024;
export const RELEASE_GROUP_SIZE = 12;

export const ProjectLaunchBrief = PlanBriefFields.pick({ characterPreset:true, voxel: true, prompt: true, locale: true, productionMode: true, previousPlanId: true });

export const ReleaseInventoryInput = z.strictObject({
  expectedCount: z.int().min(1).max(MAX_RELEASE_ITEMS),
  brief: z.string().trim().min(1).max(768_000),
  locale: z.enum(["zh-CN", "en"]),
  productionMode: z.enum(["agent", "image"]).default("agent"),
});
export type ReleaseInventoryInput = z.infer<typeof ReleaseInventoryInput>;

export const artCriteria = ["silhouette", "readability", "style", "motion", "impact"] as const;
const score = z.int().min(1).max(5);
export const ArtReviewInput = z.strictObject({
  decision: z.enum(["approved", "rework"]),
  scores: z.strictObject({ silhouette: score, readability: score, style: score, motion: score.optional(), impact: score.optional() }),
  note: z.string().trim().max(500).default(""),
});
export type ArtReviewInput = z.infer<typeof ArtReviewInput>;

export type ReleaseCounts = { expected: number; planned: number; generated: number; accepted: number; blocked: number; rework: number };
export type ReleaseGroupState = "pending" | "queued" | "planning" | "producing" | "generated" | "blocked";
export type ReleaseGroup = ReleaseCounts & {
  number: number; planId: string | null; batchId: string | null; batchState: string | null; exportId: string | null;
  state: ReleaseGroupState; error: string | null; canRetryPlanning: boolean;
};
export type ReleaseOverview = {
  autoRun: boolean;
  counts: ReleaseCounts;
  groups: ReleaseGroup[];
  detail: { number: number; items: { name: string; key: string; required: number; generated: number; accepted: number; blocked: boolean; rework: boolean }[] } | null;
};

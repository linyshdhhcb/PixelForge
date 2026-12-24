import type { EffectStage, PlanSubmission, ProductionBudget } from "./asset-plan";
import type { z } from "zod";

export type LibraryCoverFrame = { width: number; height: number; rect: [number, number, number, number] };

export interface LibraryPageView {
  assets: { id: string; name: string; family: string; kind: string; createdAt: string; updatedAt: string;
    projectId: string; projectName: string; motion: "static" | "animated" | null;
    revisionId: string | null; status: string; form: string | null; coverFileId: string | null;
    coverFrame?: LibraryCoverFrame; coverAnimationFileId?: string }[];
  total: number;
  page: number;
  limit: number;
}

export type LibraryEffectSequence = {
  name: string;
  stages: { stage: z.infer<typeof EffectStage>; frameCount: number; assetId: string; revisionId: string }[];
};

export interface LibraryDetailView {
  asset: { id: string; name: string; approvedRevisionId: string | null };
  revisions: {
    id: string; number: number; status: "candidate" | "approved" | "rejected"; styleRevisionId: string | null;
    origin: string; payload: unknown; payloadDigest: string; technicalReport: unknown;
    files: { id: string; fileKey?: string; role: string; mime: string; metadata: Record<string, unknown> }[];
  }[];
  lineage: Record<string, { revisionId: string; assetId: string; assetName: string; number: number; role: string }[]>;
  tags: string[];
  effectSequences?: Record<string, LibraryEffectSequence>;
}

export interface QualityFinding {
  version: 1;
  code: string;
  severity: "blocking" | "warning";
  slotId: string;
  profile: string;
  evidence?: unknown;
}

export interface QualityReport {
  version: 1;
  jobId: string;
  planId: string;
  digest: string;
  state: string;
  slots: { visualReview?: import("./asset-plan").ReviewSummary; revisionId?: string; id: string; profile: string; label: string; assetKey?: string; assetName?: string; requirement: string; dependencies: string[]; state: string }[];
  findings: QualityFinding[];
}

export interface RepairPlanView {
  submission: PlanSubmission;
  affected: string[];
  budget: ProductionBudget;
  requiresChargeConfirmation: boolean;
}

/** Frozen upstream revision with the approval pointer resolved at read time. */
export interface RevisionDependency {
  revisionId: string;
  assetId: string;
  assetName: string;
  number: number;
  active: boolean;
  activeRevisionId: string | null;
  activeNumber: number | null;
  direct: boolean;
}

import type { ExecutionTiming } from "../../../src/contracts/execution-timing";
import type { PlanIR, PlanSlot, SlotOutput } from "../../../src/contracts/asset-plan";
import type { StylePayload } from "../../../src/contracts/style";
import type { ReleaseCounts } from "../../../src/contracts/release";
import type { RetryBudget } from "../../../src/contracts/project-workspace";

export type Counts = { planned: number; generated: number; passed: number; pending: number; failed: number };
export type Group = Counts & { id: string; fileIds: string[] };
export type Run = { id: string; state: string; createdAt: string; planId: string | null; statusUrl: string };
export type BatchRef = { id: string; createdAt: string; state: string; count: number; planIds: string[]; execution?: ExecutionTiming };
export type Batch = { execution?: ExecutionTiming; retryableJobIds?: string[]; chargeRisk?: {job_id: string; part_key: string}[];
  retryBudgets?: (RetryBudget & { jobId: string })[]; id: string; state: string; createdAt: string; traceId: string; error: unknown;
  reservedModelRuns: number; reservedBytes: number; chunkCount: number };
export type Variant = {
  id: string; planId: string; slot: PlanSlot; status: string; artifact: SlotOutput | null;
  stage?: string | null; waitingFor?: string | null;
  originalRevisionId: string | null; hasCandidate: boolean; editing?: boolean; automatic: boolean; runId: string | null; error: unknown;
};
export type WorkspaceSummary = {
  project: { id: string; name: string; activeStyleRevisionId: string | null; createdAt: string; updatedAt: string };
  latest: { planId: string; plan: PlanIR; model: string | null; prompt: string | null } | null;
  draftBatchId?: string;
  plan: { planId: string; plan: PlanIR; locale: string } | null;
  batch: Batch | null;
  batches: BatchRef[];
  jobs: { id: string; ordinal: number; state: string; stage: string | null; error: unknown; execution?: ExecutionTiming }[];
  variants: Variant[];
  groups: Group[];
  production?: { running: number; waiting: number };
  totals: Counts;
  projectInventory?: (ReleaseCounts & { autoRun: boolean }) | null;
  libraryAssetCount?: number;
  retryBudget?: RetryBudget | null;
  events: { seq: number; kind: string; slotId: string | null; createdAt: string }[];
  runs: Run[];
  coverFileId: string | null;
  running: boolean;
  next: "scope" | "production" | "review" | "delivery";
};

export type RevisionFile = { id: string; fileKey: string; mime: string; metadata: Record<string, unknown>; sha256: string };
export type Revision = { id: string; number: number; assetId: string; predecessorId: string | null;
  status: "approved" | "candidate" | "rejected"; files: RevisionFile[];
  technicalReport: { workspaceEdit?: { machinePassed: boolean; changedPixels?: number; strategy: string } } | null };
export type EditPlan = { id: string; digest: string; sourceRevisionId: string; state: string; jobId: string | null;
  candidate: Revision | null; error: unknown;
  snapshot: { instruction: string; protect: string; frameCount: number; direction?: string; action?: string;
    modelRuns: number; dependencyIds: string[]; allowedColors: string[] | null; targetColor?: string } };
export type Style = { id: string; number: number; payload: StylePayload; payloadDigest: string; createdAt: string };

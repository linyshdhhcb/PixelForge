import type { AssetProfileId, EffectStage, SlotOutput } from "../../../../src/contracts/asset-plan";
import type { ExecutionTiming } from "../../../../src/contracts/execution-timing";
import type { PropSpec } from "../../../../src/contracts/static-prop";
import type { SpritePlan } from "../../../../src/contracts/sprite-plan";
import type { copy } from "../../../shared/copy/prop-copy";

export type CharacterMotion = { assetKey: string; direction: string; action: string };
export type Slot = {
  id: string; name: string; label: string; assetKey?: string; profile?: AssetProfileId; direction?: string; action?: string; motion?: CharacterMotion; effectStage?: EffectStage | "sequence";
  artifact: SlotOutput | null; error: unknown;
};
export type RunEvent = { seq: number; kind: keyof (typeof copy)["en"]["events"]; slotId: string | null };
export type Job = {
  id: string;
  state: "queued" | "running" | "succeeded" | "failed" | "cancelled" | "needs_attention";
  stage: "prepare" | "process" | "publish" | "submit" | "download";
  result: { fileId: string; spec: SpritePlan | PropSpec } | { planId: string } | null;
  cancelRequested: boolean;
  execution?: ExecutionTiming;
  actions: { canCancel: boolean; canRetry: boolean; retryMayCharge?: boolean };
};
export type RunSummary = { id: string; state: Job["state"]; createdAt: string; planId: string | null; statusUrl: string };
export type PropCopy = (typeof copy)[keyof typeof copy];

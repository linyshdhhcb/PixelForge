"use client";

import { useSyncExternalStore } from "react";
import type { PlanBrief } from "../../../src/contracts/asset-plan";
import { projectDraftKey } from "./project-session";
import { api } from "../../shared/api-client";

type BriefInput = Pick<PlanBrief, "prompt" | "locale" | "previousPlanId" | "productionMode" | "voxel">;
type PlanningError = "requestError" | "modelMissing" | "modelFailed" | "unsupported";
type Planning = { activityId: string } & (
  | { state: "pending" }
  | { state: "completed"; planId: string; draftBatchId?: string; previousPlanId?: string }
  | { state: "failed"; brief: BriefInput; error: PlanningError });

export const planningActivityKey = (projectId: string) => `pixelforge.planning-activity.${projectId}`;

const attempts = new Map<string, Planning>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function update(projectId: string, attempt: Planning) {
  attempts.set(projectId, attempt);
  for (const listener of listeners) listener();
}

function planningError(failure: unknown): PlanningError {
  const code = failure instanceof Error ? failure.message : "";
  if (code === "capability_missing" || code === "provider_auth") return "modelMissing";
  if (code.startsWith("provider_")) return "modelFailed";
  return code === "validation_failed" ? "unsupported" : "requestError";
}

export function startProjectPlanning(projectId: string, brief: BriefInput) {
  if (attempts.get(projectId)?.state === "pending") return;
  const activityId = crypto.randomUUID();
  update(projectId, { state: "pending", activityId });
  const draftKey = projectDraftKey(projectId);
  try {
    sessionStorage.setItem(draftKey, brief.prompt);
    sessionStorage.setItem(planningActivityKey(projectId), activityId);
  } catch {}
  // The request outlives the homepage so the detail page can track the same attempt.
  void api<{ planId: string; draftBatchId?: string }>(`/api/v1/projects/${projectId}/generation/asset-plans`, {
    method: "POST", headers: { "content-type": "application/json", "x-pixelforge-planning-activity": activityId },
    body: JSON.stringify(brief),
  })
    .then(({ planId, draftBatchId }) => {
      if (attempts.get(projectId)?.activityId !== activityId) return;
      try { sessionStorage.removeItem(draftKey); } catch {}
      update(projectId, { state: "completed", planId, draftBatchId, activityId, previousPlanId: brief.previousPlanId });
    }, failure => {
      if (attempts.get(projectId)?.activityId === activityId) update(projectId, { state: "failed", brief, error: planningError(failure), activityId });
    });
}

export function forgetProjectPlanning(projectId: string) {
  attempts.delete(projectId);
  try {
    sessionStorage.removeItem(projectDraftKey(projectId));
    sessionStorage.removeItem(planningActivityKey(projectId));
    sessionStorage.removeItem(`pixelforge:agent-workbench:${projectId}`);
  } catch {}
  for (const listener of listeners) listener();
}

export function useProjectPlanning(projectId: string) {
  return useSyncExternalStore(subscribe, () => attempts.get(projectId), () => undefined);
}

"use client";

import { useSyncExternalStore } from "react";
import type { PlanBrief } from "../../src/contracts/asset-plan";
import { projectDraftKey } from "./studio-session";
import { post } from "./workspace-api";

type BriefInput = Pick<PlanBrief, "prompt" | "locale" | "previousPlanId" | "productionMode">;
type PlanningError = "requestError" | "modelMissing" | "modelFailed" | "unsupported";
type Planning =
  | { state: "pending" }
  | { state: "completed"; planId: string }
  | { state: "failed"; brief: BriefInput; error: PlanningError };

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
  update(projectId, { state: "pending" });
  const draftKey = projectDraftKey(projectId);
  try { sessionStorage.setItem(draftKey, brief.prompt); } catch {}
  // The request outlives the homepage so the detail page can track the same attempt.
  void post<{ planId: string }>(`/api/v1/projects/${projectId}/generation/asset-plans`, brief)
    .then(({ planId }) => {
      try { sessionStorage.removeItem(draftKey); } catch {}
      update(projectId, { state: "completed", planId });
    }, failure => update(projectId, { state: "failed", brief, error: planningError(failure) }));
}

export function useProjectPlanning(projectId: string) {
  return useSyncExternalStore(subscribe, () => attempts.get(projectId), () => undefined);
}

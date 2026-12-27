import { useRef } from "react";
import { useRouter } from "next/navigation";
import type { PlanBrief } from "../../../src/contracts/asset-plan";
import { post } from "../../shared/api-client";
import { forgetProjectPlanning } from "./project-planning";
import { projectLink } from "./project-workspace-links";

type Submission = { payload: string; key: string };
type Receipt = { creationId?: string; autoProduction?: boolean };
type FollowUp = Pick<PlanBrief, "prompt" | "locale" | "previousPlanId" | "productionMode" | "voxel"> & { targetKey?: string };

// A network error can arrive after the server committed the request. Reuse the key until the input changes.
export function rememberSubmission(ref: { current: Submission | null }, input: object) {
  const payload = JSON.stringify(input);
  if (ref.current?.payload !== payload) ref.current = { payload, key: crypto.randomUUID() };
  return ref.current.key;
}

export function creationLink(projectId: string, { creationId, autoProduction }: Receipt) {
  if (creationId || autoProduction) forgetProjectPlanning(projectId);
  return projectLink(projectId, "scope", creationId ? new URLSearchParams({ creationId })
    : autoProduction ? new URLSearchParams({ view: "inventory" }) : undefined);
}

export function useAutomaticCreation(projectId: string) {
  const submission = useRef<Submission | null>(null);
  const router = useRouter();
  return async (brief: FollowUp, sourceFile?:string) => {
    const receipt = await post<Receipt>(`/api/v1/projects/${projectId}/release/intake`, { ...brief, autoGenerate: true },
      rememberSubmission(submission, { projectId, brief }));
    if (!receipt.creationId && !receipt.autoProduction) throw new Error("capability_missing");
    if(sourceFile&&receipt.creationId){
      try{sessionStorage.setItem("pf:source:"+projectId+":"+receipt.creationId,sourceFile)}catch{}
    }
    router.push(creationLink(projectId, receipt));
  };
}

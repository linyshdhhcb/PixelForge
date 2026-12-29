import { useRef } from "react";
import { useRouter } from "next/navigation";
import type { PlanBrief } from "../../../src/contracts/asset-plan";
import { post } from "../../shared/api-client";
import { forgetProjectPlanning } from "./project-planning";
import { projectLink } from "./project-workspace-links";

type Submission = { payload: string; key: string };
type Receipt = { creationId?: string; autoProduction?: boolean };
type FollowUp = Pick<PlanBrief, "prompt" | "locale" | "previousPlanId" | "productionMode" | "voxel"> & { targetKey?: string; requestedForm?:"still"|"clip" };

// A network error can arrive after the server committed the request. Reuse the key until the input changes.
export function rememberSubmission(ref: { current: Submission | null }, input: object) {
  const payload = JSON.stringify(input);
  if (ref.current?.payload !== payload) ref.current = { payload, key: crypto.randomUUID() };
  return ref.current.key;
}

export function creationLink(projectId: string, { creationId, autoProduction }: Receipt, canvas=false) {
  if (creationId || autoProduction) forgetProjectPlanning(projectId);
  if(canvas && creationId)return projectLink(projectId,"agent",new URLSearchParams({workbench:"canvas",creationId}));
  if(canvas && autoProduction)return projectLink(projectId,"scope",new URLSearchParams({view:"inventory",workbench:"canvas"}));
  return projectLink(projectId, "scope", creationId ? new URLSearchParams({ creationId })
    : autoProduction ? new URLSearchParams({ view: "inventory" }) : undefined);
}

async function submitCreation(projectId:string, brief:FollowUp, key:string, sourceFile?:string) {
    const receipt = await post<Receipt>(`/api/v1/projects/${projectId}/release/intake`, { ...brief, autoGenerate: true },
      key);
    if (!receipt.creationId && !receipt.autoProduction) throw new Error("capability_missing");
    if(sourceFile&&receipt.creationId){
      try{sessionStorage.setItem("pf:source:"+projectId+":"+receipt.creationId,sourceFile)}catch{}
    }
    return receipt;
}

export function useAutomaticCreation(projectId: string, canvas = false, onReceipt?:(receipt:Receipt)=>void) {
  const submission = useRef<Submission | null>(null);
  const router = useRouter();
  const pending = useRef(false);
  return async (brief: FollowUp, sourceFile?:string) => {
    if (pending.current) throw new Error("request_pending");
    pending.current = true;
    let receipt: Receipt;
    try {
      const input = {projectId, brief};
      let key = rememberSubmission(submission, input);
      let storageKey = "";
      if (canvas && crypto.subtle) {
        const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(input)));
        storageKey = "pf:intake:"+projectId+":"+Array.from(new Uint8Array(digest)).join(".");
        try {
          key = sessionStorage.getItem(storageKey) || key;
          sessionStorage.setItem(storageKey,key);
        } catch {}
      }
      receipt = await submitCreation(projectId, brief, key, sourceFile);
      if (storageKey) try { sessionStorage.removeItem(storageKey); } catch {}
    } finally {
      pending.current = false;
    }
    submission.current = null;
    if(onReceipt)return onReceipt(receipt);
    router.push(creationLink(projectId,receipt,canvas));
  };
}

import { executeTool } from "./tool-plan";
import { executeSet } from "../../project-workspace/sets/worker";
import { tx } from "@/i18n/locales";
import { DomainFailure } from "../../errors";
import type { JobHandler } from "../../jobs/context";
import { executeWorkspaceRevision } from "../../project-workspace/workspace-revisions";
import { executeAssetPlan } from "./execute-asset-plan";
import { executeCreation } from "../planning/creation-job";

export function legacyGenerationDisabled(): never {
  throw new DomainFailure("capability_missing", tx("Recrie o plano com geração por agente", "Create a new plan with Agent-authored geometry"),
    { reason: "agent_geometry_required" });
}

export const handleGenerationJob: JobHandler = async (ctx) => {
  const input: unknown = JSON.parse(ctx.job.request_json);
  if (input && typeof input === "object" && "type" in input) {
    if(input.type==="asset-tool/1")return executeTool(ctx);
    if (input.type === "revision-set/1") return executeSet(ctx, input as {type:string,id:string,digest:string});
    if (input.type === "asset-plan/1") return executeAssetPlan(ctx, input);
    if (input.type === "workspace-creation/1") return executeCreation(ctx, input);
    if (input.type === "workspace-revision/1") return executeWorkspaceRevision(ctx, input);
  }
  legacyGenerationDisabled();
};

import { tx } from "@/i18n/locales";
import { DomainFailure } from "../errors";
import type { JobHandler } from "../jobs/context";
import { executeAssetPlan } from "./execute-asset-plan";

export function legacyGenerationDisabled(): never {
  throw new DomainFailure("capability_missing", tx("Recrie o plano com geração por agente", "Create a new plan with Agent-authored geometry"),
    { reason: "agent_geometry_required" });
}

export const generateStaticProp: JobHandler = async (ctx) => {
  const input: unknown = JSON.parse(ctx.job.request_json);
  if (input && typeof input === "object" && "type" in input && input.type === "asset-plan/1") return executeAssetPlan(ctx, input);
  legacyGenerationDisabled();
};

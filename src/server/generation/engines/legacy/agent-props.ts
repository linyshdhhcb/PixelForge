import { z } from "zod";
import { Id } from "@/contracts/common";
import { SpritePlan } from "@/contracts/sprite-plan";
import type { PropBrief } from "@/contracts/static-prop";
import { canonicalDigest } from "@/domain/canonical-json";
import { tx } from "@/i18n/locales";
import { getProject, getStyleRevision } from "../../../catalog/catalog";
import { DomainFailure } from "../../../errors";
import type { HandlerContext } from "../../../jobs/context";
import type { Studio } from "../../../studio";
import { iso, newId } from "../../../util";
import { planSprite } from "./pi-planner";
import { PIXELBOLT_ENGINE, renderSpritePlan } from "../pixelbolt/pixelbolt";
import { publishGeneratedProp } from "../../execution/publish-artifact";

const AgentPropRequest = z.strictObject({
  planId: Id, spec: SpritePlan, model: z.string(), styleRevisionId: Id,
  prompt: z.string(), engineVersion: z.literal(PIXELBOLT_ENGINE), inputDigest: z.string(),
});
type AgentPropRequest = z.infer<typeof AgentPropRequest>;

export async function prepareAgentProp(studio: Studio, projectId: string, brief: PropBrief) {
  const { activeStyleRevisionId } = getProject(studio.db, projectId);
  if (!activeStyleRevisionId) {
    throw new DomainFailure("validation_failed", tx("O projeto precisa de um estilo ativo", "The project needs an active style"));
  }
  const style = getStyleRevision(studio.db, projectId, activeStyleRevisionId);
  const planned = await planSprite(brief, style.payload.palette, studio.config.paths.dataDir);
  const planId = newId("pln");
  studio.db.run(
    `INSERT INTO sprite_plans (id, project_id, style_revision_id, prompt, model, plan_json, created_at)
     VALUES (:id, :project, :style, :prompt, :model, :plan, :created)`,
    { id: planId, project: projectId, style: style.id, prompt: brief.prompt, model: planned.model,
      plan: JSON.stringify(planned.spec), created: iso(studio.clock.now()) },
  );
  return { planId, spec: planned.spec, model: planned.model, engineVersion: PIXELBOLT_ENGINE };
}

export function requestAgentProp(studio: Studio, projectId: string, planId: string, idempotencyKey: string) {
  const plan = studio.db.get<{ style_revision_id: string; prompt: string; model: string; plan_json: string }>(
    "SELECT style_revision_id, prompt, model, plan_json FROM sprite_plans WHERE id = :id AND project_id = :project",
    { id: planId, project: projectId },
  );
  if (!plan) throw new DomainFailure("not_found", tx("Plano não encontrado neste projeto", "Sprite plan not found in this project"));
  const spec = SpritePlan.parse(JSON.parse(plan.plan_json));
  const recipe = { spec, styleRevisionId: plan.style_revision_id, engineVersion: PIXELBOLT_ENGINE } as const;
  const request: AgentPropRequest = {
    ...recipe, planId, prompt: plan.prompt, model: plan.model, inputDigest: canonicalDigest(recipe),
  };
  return studio.queue.enqueue({ projectId, kind: "generation", request, idempotencyKey });
}

export async function generateAgentProp(ctx: HandlerContext, input: unknown) {
  const request = AgentPropRequest.safeParse(input);
  if (!request.success) {
    throw new DomainFailure("capability_missing", tx("Receita de geração não suportada", "Generation recipe is unsupported"));
  }
  const { spec, styleRevisionId, prompt, model, planId, inputDigest, engineVersion } = request.data;
  const style = getStyleRevision(ctx.db, ctx.job.project_id, styleRevisionId);
  ctx.checkpoint();
  ctx.queue.setStage(ctx.attempt, "process");
  const image = renderSpritePlan(spec, style.payload.palette);
  const provenance = { planId, prompt, model, spec, inputDigest, engineVersion };
  await publishGeneratedProp(ctx, {
    name: spec.title, kind: "misc", itemKey: `prop-${planId.slice(4, 16)}`,
    size: spec.size, styleRevisionId, image, provenance,
    result: { planId, model, spec, inputDigest, engineVersion, styleRevisionId },
  });
}

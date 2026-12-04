import { z } from "zod";
import { PropSubmission, type PropBrief } from "@/contracts/static-prop";
import { canonicalDigest } from "@/domain/canonical-json";
import { tx } from "@/i18n/locales";
import { getProject, getStyleRevision } from "../catalog/catalog";
import { DomainFailure } from "../errors";
import type { JobHandler } from "../jobs/context";
import type { Studio } from "../studio";
import { interpretPropBrief } from "./prop-brief";
import { PROP_ENGINE_VERSION, renderStaticProp } from "./prop-renderer";
import { generateAgentProp } from "./agent-props";
import { executeAssetPlan } from "./execute-asset-plan";
import { publishGeneratedProp } from "./publish-prop";

const templates = {
  potion: { kind: "consumable", en: "Potion bottle", "zh-CN": "药水瓶" },
  coin: { kind: "misc", en: "Coin", "zh-CN": "金币" },
  key: { kind: "key_item", en: "Key", "zh-CN": "钥匙" },
} as const;

export function preparePropSpec(studio: Studio, projectId: string, brief: PropBrief) {
  const { activeStyleRevisionId } = getProject(studio.db, projectId);
  if (!activeStyleRevisionId) {
    throw new DomainFailure("validation_failed", tx("O projeto precisa de um estilo ativo", "The project needs an active style"));
  }
  return { ...interpretPropBrief(brief), styleRevisionId: activeStyleRevisionId };
}

export function requestStaticProp(studio: Studio, projectId: string, input: PropSubmission, idempotencyKey: string) {
  const style = getStyleRevision(studio.db, projectId, input.styleRevisionId);
  const engineVersion = PROP_ENGINE_VERSION;
  const recipe = { spec: input.spec, styleRevisionId: style.id, styleDigest: style.payloadDigest, engineVersion };
  const seed = input.seed ?? Number.parseInt(canonicalDigest(recipe).slice(0, 8), 16);
  const request = { ...input, seed, engineVersion, inputDigest: canonicalDigest({ ...recipe, seed }) };
  return studio.queue.enqueue({ projectId, kind: "generation", request, idempotencyKey });
}

const FrozenPropRequest = PropSubmission.extend({
  seed: PropSubmission.shape.seed.unwrap(),
  engineVersion: z.literal(PROP_ENGINE_VERSION),
  inputDigest: z.string().regex(/^[0-9a-f]{64}$/),
});

export const generateStaticProp: JobHandler = async (ctx) => {
  const input: unknown = JSON.parse(ctx.job.request_json);
  if (input && typeof input === "object" && "type" in input && input.type === "asset-plan/1") return executeAssetPlan(ctx, input);
  if (input && typeof input === "object" && "planId" in input) return generateAgentProp(ctx, input);
  const request = FrozenPropRequest.safeParse(input);
  if (!request.success) {
    throw new DomainFailure("capability_missing", tx("Receita de geração não suportada", "Generation recipe is unsupported"));
  }
  const { spec, seed, locale, prompt, styleRevisionId, engineVersion, inputDigest } = request.data;
  const projectId = ctx.job.project_id;
  const style = getStyleRevision(ctx.db, projectId, styleRevisionId);
  const template = templates[spec.template];
  const { size } = spec;

  ctx.checkpoint();
  ctx.queue.setStage(ctx.attempt, "process");
  await publishGeneratedProp(ctx, {
    name: template[locale], kind: template.kind, itemKey: spec.template, size, styleRevisionId,
    image: renderStaticProp(spec, seed, style.payload.palette),
    provenance: { prompt, spec, seed, engineVersion, inputDigest },
    result: { spec, seed, engineVersion, inputDigest, styleRevisionId },
  });
};

import { activePlannerModel } from "@/agent/pi-session";
import type { PlanSlot, SlotOutput } from "@/contracts/asset-plan";
import { canonicalDigest } from "@/domain/canonical-json";
import { tx } from "@/i18n/locales";
import { DomainFailure } from "../errors";
import type { HandlerContext } from "../jobs/context";
import type { PartRow } from "../jobs/queue";
import { type EventName, measure, observe, withObservationFields } from "../observability";
import { iso, parseJson } from "../util";
import { addRunEvent, artifactBytes, AssetRunRequest, getCachedOutput, getSharedRecipe, lookupAssetPlan, precedingSlotOutput, sharedRecipeKey, slotCacheKey, type SlotCheckpoint } from "./asset-harness";
import { lockedEngine, type RenderContext } from "./engines";
import { recordGeneratedProp, stageProp } from "./publish-prop";
import { executionById } from "../runtime-settings";
import { imageIdentity } from "./image-engine";
import { publishRiggedMotion } from "./publish-rigged-motion";
import { upstreamOutput } from "./workspace-batches";
import { withAgentReplyScope } from "./agent-replies";

export function executeAssetPlan(ctx: HandlerContext, payload: unknown) {
  const input = AssetRunRequest.parse(payload);
  return withAgentReplyScope({ db: ctx.db, clock: ctx.clock, projectId: ctx.job.project_id, planId: input.planId, attempt: ctx.attempt },
    () => runAssetPlan(ctx, input));
}

async function runAssetPlan(ctx: HandlerContext, input: AssetRunRequest) {
  const projectId = ctx.job.project_id;
  const { plan, previousPlanId, executionId } = lookupAssetPlan(ctx.db, projectId, input.planId);
  if (input.executionId && input.executionId !== executionId) {
    throw new DomainFailure("revision_conflict", "The queued executor does not match the asset plan.");
  }
  const execution = input.executionId ? executionById(ctx, input.executionId) : undefined;
  if (plan.digest !== input.digest) {
    throw new DomainFailure("revision_conflict", tx("Versão do plano mudou", "Plan revision changed"));
  }
  const byId = new Map(plan.slots.map(slot => [slot.id, slot]));
  const slots = input.slots.map(id => byId.get(id)!);
  const parts = new Map(ctx.queue.ensureParts(ctx.attempt, input.slots.map(partKey => ({ partKey }))).map(part => [part.part_key, part]));
  const output = new Map<string, SlotOutput>();
  for (const [slotId, jobId] of Object.entries(input.upstreamJobs ?? {})) {
    output.set(slotId, upstreamOutput(ctx.db, projectId, jobId, input.planId, slotId));
  }
  let spent = [...parts.values()].reduce((sum, part) => sum + part.submit_count, 0);
  let outputBytes = 0;
  const event = (kind: EventName, slotId?: string, details?: Record<string, unknown>) => {
    addRunEvent(ctx.db, ctx.job.id, iso(ctx.clock.now()), kind, slotId, details);
    const level = kind === "slot.failed" || kind === "slot.qa_failed" ? "error" : kind === "slot.needs_attention" ? "warn" : "info";
    observe(kind, details, { level, fields: { slotId } });
  };

  function change(part: PartRow, patch: Parameters<typeof ctx.queue.updatePart>[2], kind: EventName, details?: Record<string, unknown>, countSubmission = false) {
    return ctx.db.transaction(() => {
      const updated = ctx.queue.updatePart(ctx.attempt, part.part_key, patch, { countSubmission });
      event(kind, part.part_key, details);
      return updated;
    });
  }

  function canFit(artifact: SlotOutput) {
    if (outputBytes + artifactBytes(artifact) > input.outputBytes) {
      throw new DomainFailure("budget_exceeded", tx("Limite de arquivos excedido", "Output byte budget exceeded"));
    }
  }

  function useOutput(slot: PlanSlot, artifact: SlotOutput) {
    output.set(slot.id, artifact);
    outputBytes += artifactBytes(artifact);
  }

  for (const plannedSlot of slots) {
    ctx.checkpoint();
    let part = parts.get(plannedSlot.id)!;
    let checkpoint = parseJson<SlotCheckpoint>(part.processed_json);
    const planned = plannedSlot.engine;
    const primaryAvailable = planned && lockedEngine(planned, plannedSlot.spec);
    const fallback = !checkpoint?.recipe && !primaryAvailable && planned
      ? plannedSlot.engineCandidates?.find(candidate =>
        candidate.modelRuns <= planned.modelRuns && candidate.outputBytes <= planned.outputBytes &&
        lockedEngine(candidate, plannedSlot.spec))
      : undefined;
    const choice = checkpoint?.engine ?? fallback ?? planned;
    const slot = choice && (choice.id !== planned?.id || choice.version !== planned.version)
      ? { ...plannedSlot, engine: choice, digest: canonicalDigest({ digest: plannedSlot.digest, fallback: choice }) }
      : plannedSlot;
    if (checkpoint?.output) {
      canFit(checkpoint.output);
      observe("slot.reused", { revisionId: checkpoint.output.revisionId, sha256: checkpoint.output.sha256 }, { fields: { slotId: slot.id } });
      useOutput(slot, checkpoint.output);
      continue;
    }
    const engine = slot.engine && lockedEngine(slot.engine, slot.spec);
    if (!engine || slot.blockedBy.length || slot.requirement === "excluded") {
      throw new DomainFailure("capability_missing", tx("Crie um novo plano de geração por agente", "Replan with an Agent-authored geometry engine"),
        { slotId: slot.id, reason: "agent_geometry_required" });
    }
    const loggedEngine = engine.version.includes("/") ? engine.version : engine.id + "/" + engine.version;
    if (part.remote_state === "sending" || part.remote_state === "uncertain") {
      const issue = new DomainFailure("submission_uncertain", tx("A chamada anterior pode ter sido cobrada", "The previous model call may have been charged"),
        { slotId: slot.id });
      ctx.queue.fenced(ctx.attempt, () => {
        change(part, { remote_state: "uncertain", error_json: JSON.stringify(issue.toJSON()) }, "slot.needs_attention");
        ctx.queue.needsAttention(ctx.attempt, issue);
      });
      return;
    }

    const dependencies = slot.dependencies.map(slotId => {
      const item = output.get(slotId);
      if (!item) throw new DomainFailure("coverage_incomplete", tx("Uma dependência não foi produzida", "An asset dependency was not produced"), { slotId: slot.id });
      return { ...item, slotId };
    });
    const isFarm = slot.spec.production === "farm-map";
    const previous = precedingSlotOutput(ctx.db, projectId, previousPlanId, slot.id);
    const base = isFarm && slot.spec.layout?.repair ? previous : null;
    const previousMetadata = base?.metadataSha256 ? async () => {
      const bytes = await ctx.blobs.read(base.metadataSha256!);
      if (new Bun.CryptoHasher("sha256").update(bytes).digest("hex") !== base.metadataSha256) {
        throw new DomainFailure("validation_failed", "Previous map does not match its approved revision", { reason: "repair_base_hash_mismatch" });
      }
      return bytes;
    } : undefined;
    const linkedRevisions = (slot.spec.production === "npc" && slot.spec.variant.expression) || slot.spec.variant.effectStage === "sequence" || isFarm
      ? dependencies.map(item => item.revisionId) : undefined;
    if (base) linkedRevisions?.push(base.revisionId);
    const cacheKey = slotCacheKey(slot, input, linkedRevisions);
    const cached = getCachedOutput(ctx.db, projectId, cacheKey);
    if (cached && await ctx.blobs.verify(cached.sha256) &&
        (!cached.metadataSha256 || await ctx.blobs.verify(cached.metadataSha256)) &&
        (!cached.auxiliary || (await Promise.all(cached.auxiliary.map(file => ctx.blobs.verify(file.sha256)))).every(Boolean))) {
      ctx.checkpoint();
      canFit(cached);
      change(part, { processed_json: JSON.stringify({ output: cached }), remote_state: "completed", error_json: null },
        "slot.reused", { revisionId: cached.revisionId, sha256: cached.sha256 });
      useOutput(slot, cached);
      continue;
    }

    const recipeKey = sharedRecipeKey(slot, plan, input);
    const savedRecipe = getSharedRecipe(ctx.db, projectId, recipeKey);
    if (!checkpoint?.recipe && savedRecipe) {
      checkpoint = { recipe: savedRecipe, ...(choice && { engine: choice }) };
      part = change(part, { remote_state: "completed", processed_json: JSON.stringify(checkpoint) }, "slot.recipe_reused");
    }
    if (!checkpoint?.recipe) {
      const modelRuns = slot.engine!.modelRuns;
      if (spent + modelRuns > input.modelRuns) {
        throw new DomainFailure("budget_exceeded", tx("Limite de chamadas do modelo atingido", "Model run budget exhausted"), { slotId: slot.id, spent });
      }
      if (modelRuns > 0 && (execution?.production === "image" ? imageIdentity(execution) : activePlannerModel(execution)).fingerprint !== input.planner.fingerprint) {
        throw new DomainFailure("revision_conflict", tx("O modelo mudou desde a confirmação", "Model configuration changed since confirmation"));
      }
      ctx.queue.setStage(ctx.attempt, modelRuns > 0 ? "submit" : "process");
      part = change(part, { remote_state: modelRuns > 0 ? "sending" : "not_sent", error_json: null,
        processed_json: JSON.stringify({ ...(choice && { engine: choice }) }) },
        "slot.started", { engine: loggedEngine, modelRuns, fallback: slot !== plannedSlot }, modelRuns > 0);
      spent += modelRuns;
      try {
        const recipe = await withObservationFields({ slotId: slot.id }, () => measure("slot.prepare", () => engine.prepare(slot.spec, {
          dataDir: ctx.config.paths.dataDir, execution, locale: input.locale, signal: ctx.signal,
          dependencies,
          ...(previousMetadata && { readPreviousMetadata: async () => JSON.parse(new TextDecoder().decode(await previousMetadata())) }),
          async readDependencyMetadata(slotId) {
            const sha = dependencies.find(item => item.slotId === slotId)?.metadataSha256;
            if (!sha || !await ctx.blobs.verify(sha)) throw new DomainFailure("coverage_incomplete", "Dependency metadata is missing or invalid", { slotId });
            return JSON.parse(new TextDecoder().decode(await ctx.blobs.read(sha)));
          },
        }), "worker", { engine: loggedEngine, modelRuns }));
        checkpoint = { recipe, ...(choice && { engine: choice }) };
        part = change(part, { remote_state: "completed", processed_json: JSON.stringify(checkpoint) }, "slot.recipe_saved");
      } catch (error) {
        ctx.checkpoint();
        if (!(error instanceof DomainFailure)) throw error;
        const ambiguous = modelRuns > 0 && (error.code === "provider_unavailable"
          || (error.code === "provider_rejected" && Number(error.details?.providerStatus) >= 500));
        if (ambiguous) {
          const issue = new DomainFailure("submission_uncertain", tx("Resultado da chamada do modelo é incerto", "The model call outcome is uncertain"),
            { slotId: slot.id, previousCode: error.code });
          ctx.queue.fenced(ctx.attempt, () => {
            change(part, { remote_state: "uncertain", error_json: JSON.stringify(issue.toJSON()) }, "slot.needs_attention");
            ctx.queue.needsAttention(ctx.attempt, issue);
          });
          return;
        }
        change(part, { remote_state: "rejected", error_json: JSON.stringify(error.toJSON()) }, "slot.failed", { code: error.code });
        throw error;
      }
    }

    ctx.checkpoint();
    ctx.queue.setStage(ctx.attempt, "process");
    let image: Awaited<ReturnType<typeof engine.generate>>;
    let recipe = savedRecipe ?? checkpoint.recipe;
    const renderContext: RenderContext = {
      workDir: ctx.workDir, signal: ctx.signal, dependencies,
      ...(previousMetadata && { readPreviousMetadata: previousMetadata }),
      async readDependency(slotId, format) {
        const dependency = dependencies.find(item => item.slotId === slotId);
        const sha = format === "png" ? dependency?.sha256 : dependency?.metadataSha256;
        if (!sha) throw new DomainFailure("coverage_incomplete", "Dependency file is missing", { slotId, format });
        return ctx.blobs.read(sha);
      },
    };
    try {
      const render = () => withObservationFields({ slotId: slot.id }, () =>
        measure("slot.render", () => engine.generate(recipe, slot.spec, renderContext), "worker", { engine: loggedEngine }));
      image = await render();
      if (recipeKey && !savedRecipe) {
        const storedRecipe = ctx.queue.fenced(ctx.attempt, () => {
          ctx.db.run(`INSERT INTO pixelbolt_recipes (project_id, digest, recipe_json)
            VALUES (:project, :digest, :recipe) ON CONFLICT DO NOTHING`,
            { project: projectId, digest: recipeKey, recipe: JSON.stringify(recipe) });
          return getSharedRecipe(ctx.db, projectId, recipeKey);
        });
        if (JSON.stringify(recipe) !== JSON.stringify(storedRecipe)) {
          recipe = storedRecipe;
          image = await render();
        }
      }
    } catch (error) {
      if (error instanceof DomainFailure) {
        change(part, { processed_json: null, error_json: JSON.stringify(error.toJSON()) }, "slot.qa_failed", { code: error.code });
      }
      throw error;
    }
    ctx.checkpoint();
    const inspection = await withObservationFields({ slotId: slot.id }, () =>
      measure("slot.inspect", () => engine.inspect(image), "worker", { engine: loggedEngine }));
    const metadataBytes = image.metadata && new TextEncoder().encode(JSON.stringify({
      version: 1, asset: slot.spec.key, type: slot.spec.production, variant: slot.spec.variant.key,
      size: [image.width, image.height], engine: engine.version, imageFile: `pixelforge-${slot.id.replaceAll(":", "-")}.png`,
      ...(image.auxiliary?.some(extra => extra.key === "layers") && { layersFile: `pixelforge-${slot.id.replaceAll(":", "-")}-layers.png` }),
      ...(isFarm && { styleRevisionId: plan.styleRevisionId, previousMapRevisionId: base?.revisionId,
        atlasFile: `pixelforge-${slot.id.replaceAll(":", "-")}-atlas.png`,
        layersFile: `pixelforge-${slot.id.replaceAll(":", "-")}-layers.png` }),
      ...(image.preview ? { preview: image.preview } : { pivot: image.pivot }), ...image.metadata,
    }));
    const extraBytes = image.auxiliary?.reduce((total, raster) => total + raster.png.byteLength, 0) ?? 0;
    const baseBytes = image.riggedMotion?.base.png.byteLength ?? 0;
    if (outputBytes + image.png.byteLength + extraBytes + baseBytes + (metadataBytes?.byteLength ?? 0) > input.outputBytes) {
      throw new DomainFailure("budget_exceeded", tx("Limite de arquivos excedido", "Output byte budget exceeded"), { slotId: slot.id });
    }
    const blob = await stageProp(ctx, image.png, slot.digest);
    const metadata = metadataBytes && await ctx.blobs.putBytes(metadataBytes);
    const baseImage = image.riggedMotion && await ctx.blobs.putBytes(image.riggedMotion.base.png);
    const auxiliary = await Promise.all((image.auxiliary ?? []).map(async ({ key, png, width, height }) => ({
      key, width, height, stored: await ctx.blobs.putBytes(png),
    })));
    ctx.queue.setStage(ctx.attempt, "publish");
    const artifact = await withObservationFields({ slotId: slot.id }, () =>
      measure("slot.publish", () => ctx.queue.fenced(ctx.attempt, () => {
      const candidate = getCachedOutput(ctx.db, projectId, cacheKey);
      const existing = candidate && (candidate.revisionId !== cached?.revisionId ||
        (candidate.sha256 === blob.sha256 && candidate.metadataSha256 === metadata?.sha256 &&
          auxiliary.every(file => candidate.auxiliary?.some(saved => saved.key === file.key && saved.sha256 === file.stored.sha256)))) ? candidate : null;
      if (!existing && baseImage && image.riggedMotion && image.catalog) {
        image.catalog.payload = publishRiggedMotion(ctx, plan.styleRevisionId, image.riggedMotion, baseImage, image.catalog.payload).payload;
      }
      const result = existing ?? recordGeneratedProp(ctx, {
        name: (slot.spec.variant.key === "default" ? slot.spec.name : `${slot.spec.name} · ${slot.spec.variant.label}`).slice(0, 120),
        kind: slot.spec.production === "equipment" ? "gear" : "misc",
        itemKey: `prop-${(recipeKey ?? slot.digest).slice(0, 16)}`, size: slot.spec.size,
        role: slot.spec.production === "icon" ? "icon" : "world", state: slot.spec.variant.state ?? slot.spec.variant.key,
        styleRevisionId: plan.styleRevisionId, image, previous: cached ?? previous,
        provenance: { planId: input.planId, slotId: slot.id, slotDigest: slot.digest, model: input.planner.id,
          engineVersion: engine.version, spec: slot.spec, recipe, recipeKey,
          dependencies: dependencies.map(item => item.revisionId), qa: { ...inspection, ...image.metadata } },
        result: {},
      }, blob, metadata, auxiliary);
      canFit(result);
      ctx.db.run(`INSERT INTO asset_plan_outputs (project_id, digest, revision_id, output_json)
        VALUES (:project, :digest, :revision, :output) ON CONFLICT(project_id, digest) DO UPDATE
        SET revision_id = excluded.revision_id, output_json = excluded.output_json`,
        { project: projectId, digest: cacheKey, revision: result.revisionId, output: JSON.stringify(result) });
      change(part, { remote_state: "completed", processed_json: JSON.stringify({ output: result }), error_json: null },
        existing ? "slot.reused" : "slot.published", { revisionId: result.revisionId, sha256: result.sha256,
          ...(result.preview?.kind === "animation" && { frameCount: result.preview.frames.length }) });
      return result;
    }), "worker", { engine: loggedEngine }));
    useOutput(slot, artifact);
  }

  ctx.queue.succeed(ctx.attempt, () => {
    event("run.completed", undefined, { completed: input.slots.length, modelRuns: spent, outputBytes });
    return { planId: input.planId, digest: input.digest, artifacts: input.slots.map(slotId => ({ slotId, ...output.get(slotId)! })),
      modelRuns: spent, outputBytes };
  });
}

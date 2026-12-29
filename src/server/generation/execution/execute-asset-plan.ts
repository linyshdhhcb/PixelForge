import { publishPreview } from "../canvas-preview";
import { reviewSummary } from "../engines/review/service";
import { artifactBytes, getCachedOutput, getSharedRecipe, productionKeys, restoreVoxelCheckpoint,
  voxelCheckpoint, type VoxelCheckpoint } from "../production-cache";
import { inspectActorFrames, assertRenderedDelivery, deliveryMismatch, registeredDelivery, verifyDeliveryFiles } from "../delivery-integrity";
import { runProductionSlots } from "./production-scheduler";
import path from "node:path";
import { mkdir } from "node:fs/promises";
import {inspectStyle} from "../engines/style-inspection";
import { drawingReference } from "@/agent/pixelbolt-references";
import { activePlannerModel } from "@/agent/pi-session";
import type { PlanSlot, SlotOutput } from "@/contracts/asset-plan";
import { canonicalDigest, canonicalJson } from "@/domain/canonical-json";
import { tx } from "@/i18n/locales";
import { DomainFailure } from "../../errors";
import type { HandlerContext } from "../../jobs/context";
import type { PartRow } from "../../jobs/queue";
import { type EventName, measure, observe, withObservationFields } from "../../observability";
import { iso, parseJson } from "../../util";
import { addRunEvent, AssetRunRequest, lookupAssetPlan, type SlotCheckpoint } from "../planning/asset-harness";
import { lockedEngine, type RenderContext } from "../engines/registry";
import { recordGeneratedProp, stageProp } from "./publish-artifact";
import { environmentProvider, executionById } from "../../runtime-settings";
import { imageIdentity } from "../engines/image-engine";
import { publishRiggedMotion } from "./publish-rigged-motion";
import { assertBoundInputs, verifyInputFiles, type BoundInput } from "./production-dependencies";
import { withAgentReplyScope } from "../agent-replies";

export function executeAssetPlan(ctx: HandlerContext, payload: unknown) {
  const input = AssetRunRequest.parse(payload);
  return withAgentReplyScope({ db: ctx.db, clock: ctx.clock, projectId: ctx.job.project_id, planId: input.planId, attempt: ctx.attempt,
    preview(slotId,bytes) {
      if (!ctx.signal.aborted) publishPreview(ctx.config.paths.dataDir,{
        projectId:ctx.job.project_id, jobId:ctx.job.id, attemptId:ctx.attempt.id, slotId,
      },bytes);
    },
    report(slotId, progress) {
      if (ctx.signal.aborted) return;
      const { kind, ...details } = progress;
      try {
        ctx.queue.fenced(ctx.attempt, () => {
          addRunEvent(ctx.db, ctx.job.id, iso(ctx.clock.now()), kind, slotId, details);
        });
        observe(kind, "round" in progress ? { attempt: progress.round, correction: progress.reason } : {},
          { fields: { slotId } });
      } catch {
        // Progress must never turn a paid submission into an uncertain retry.
        observe("agent.reply_write_failed", { reason: "storage" }, { level: "warn", fields: { slotId } });
      }
    } },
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
  const slots = input.slots.map(id => {
    const slot = byId.get(id);
    if (!slot) throw new DomainFailure("coverage_incomplete", "The frozen plan is missing a selected variant.", { slotId: id });
    return slot;
  });
  const provider = execution?.production === "image" ? execution.image : execution?.chat ?? environmentProvider("chat");
  const scope = canonicalDigest({ url: provider?.baseUrl, credential: provider?.apiKey, fallback: provider ? undefined : input.planner.fingerprint });
  const submitted = () => ctx.queue.parts(ctx.job.id).reduce((sum, part) => sum + part.submit_count, 0);
  const publishedBytes = () => ctx.queue.parts(ctx.job.id).reduce((sum, part) => {
    const saved = parseJson<SlotCheckpoint>(part.processed_json)?.output;
    return sum + (part.accounted_bytes ?? (saved ? artifactBytes(saved) : 0));
  }, 0);
  const event = (kind: EventName, slotId?: string, details?: Record<string, unknown>) => {
    addRunEvent(ctx.db, ctx.job.id, iso(ctx.clock.now()), kind, slotId, details);
    const level = kind === "slot.failed" || kind === "slot.qa_failed" ? "error" : kind === "slot.needs_attention" ? "warn" : "info";
    observe(kind, details, { level, fields: { slotId } });
  };

  function change(part: PartRow, patch: Parameters<typeof ctx.queue.updatePart>[2], kind: EventName, details?: Record<string, unknown>, countSubmission: boolean | number = false) {
    return ctx.db.transaction(() => {
      const updated = ctx.queue.updatePart(ctx.attempt, part.part_key, patch, { countSubmission });
      event(kind, part.part_key, details);
      return updated;
    });
  }

  function canFit(artifact: SlotOutput) {
    if (publishedBytes() + artifactBytes(artifact) > input.outputBytes) {
      throw new DomainFailure("budget_exceeded", "Output byte budget exceeded");
    }
  }

  async function produce(plannedSlot: PlanSlot, dependencies: BoundInput[], signal: AbortSignal, previous: SlotOutput | null) {
    ctx.checkpoint();
    let part = ctx.queue.parts(ctx.job.id).find(item => item.part_key === plannedSlot.id)!;
    assertBoundInputs(ctx, input, byId, dependencies, part.dependency_json);
    ctx.queue.updatePart(ctx.attempt, part.part_key, { dependency_json: JSON.stringify(dependencies), execution_state: "running", execution_stage: "prepare", wait_for: null });
    await verifyInputFiles(ctx, dependencies);
    let checkpoint = parseJson<VoxelCheckpoint>(part.processed_json);
    const voxel = plannedSlot.spec.production === "voxel-static";
    if (voxel && checkpoint?.recipe) {
      if (checkpoint.recipeDigest !== canonicalDigest(checkpoint.recipe) || checkpoint.slotDigest !== plannedSlot.digest ||
          !checkpoint.engine || canonicalDigest(checkpoint.engine) !== canonicalDigest(plannedSlot.engine))
        throw new DomainFailure("revision_conflict", "Voxel checkpoint no longer matches the frozen plan.",
          { slotId: plannedSlot.id, reason: "voxel_checkpoint_mismatch" });
      checkpoint = voxelCheckpoint(plannedSlot, checkpoint.recipe);
    }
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
    const engine = slot.engine && lockedEngine(slot.engine, slot.spec);
    if (!engine || slot.blockedBy.length || slot.requirement === "excluded") {
      throw new DomainFailure("capability_missing", tx("Crie um novo plano de geração por agente", "Replan with an Agent-authored geometry engine"),
        { slotId: slot.id, reason: "agent_geometry_required" });
    }
    const loggedEngine = engine.version.includes("/") ? engine.version : engine.id + "/" + engine.version;
    if (part.remote_state === "sending" || part.remote_state === "uncertain") {
      const issue = new DomainFailure("submission_uncertain", tx("A chamada anterior pode ter sido cobrada", "The previous model call may have been charged"),
        { slotId: slot.id });
      throw issue;
    }

    const metadataBySlot = new Map<string, unknown>();
    async function readDependencyMetadata(slotId: string) {
      if (metadataBySlot.has(slotId)) return metadataBySlot.get(slotId);
      const sha = dependencies.find(item => item.slotId === slotId)?.metadataSha256;
      if (!sha) throw new DomainFailure("coverage_incomplete", "Dependency metadata is missing.", { slotId });
      const bytes = await ctx.blobs.read(sha);
      if (new Bun.CryptoHasher("sha256").update(bytes).digest("hex") !== sha) {
        throw new DomainFailure("coverage_incomplete", "Dependency metadata checksum is invalid.", { slotId });
      }
      try {
        const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
        metadataBySlot.set(slotId, value);
        return value;
      } catch { throw new DomainFailure("coverage_incomplete", "Dependency metadata is invalid.", { slotId }); }
    }
    await engine.validateInputs?.(slot.spec, { dependencies, readDependencyMetadata });
    const isFarm = slot.spec.production === "farm-map";
    const { cacheKey, recipeKey, base } = productionKeys(slot, plan, input, dependencies.map(item => item.revisionId), previous);
    const previousMetadata = base?.metadataSha256 ? async () => {
      const bytes = await ctx.blobs.read(base.metadataSha256!);
      if (new Bun.CryptoHasher("sha256").update(bytes).digest("hex") !== base.metadataSha256) {
        throw new DomainFailure("validation_failed", "Previous map does not match its approved revision", { reason: "repair_base_hash_mismatch" });
      }
      return bytes;
    } : undefined;
    const cached = getCachedOutput(ctx.db, projectId, cacheKey);
    if (cached && !deliveryMismatch(slot, cached) && registeredDelivery(ctx.db, projectId, cached, slot) &&
        await verifyDeliveryFiles(ctx.blobs, cached)) {
      ctx.checkpoint();
      ctx.queue.fenced(ctx.attempt, () => {
        assertBoundInputs(ctx, input, byId, dependencies, part.dependency_json);
        if (canonicalDigest(getCachedOutput(ctx.db, projectId, cacheKey)) !== canonicalDigest(cached) ||
            !registeredDelivery(ctx.db, projectId, cached, slot)) throw new DomainFailure("revision_conflict", "Cached revision changed.");
        canFit(cached);
        change(part, { processed_json: JSON.stringify({ output: cached }), accounted_bytes: artifactBytes(cached), remote_state: "completed", execution_state: "published", execution_stage: "publish", error_json: null },
          "slot.reused", { revisionId: cached.revisionId, sha256: cached.sha256 });
      });
      return cached;
    }

    // A hit was budgeted at zero model calls. Repair missing blobs from the
    // frozen recipe or stop, never substitute an unreserved provider call.
    if (cached && voxel) {
      checkpoint = restoreVoxelCheckpoint(ctx.db, projectId, slot, cached);
      part = change(part, { remote_state: "completed", processed_json: JSON.stringify(checkpoint) }, "slot.recipe_reused",
        { reason: "invalid_stored_delivery" });
    } else if (cached && !checkpoint?.recipe) {
      const stored = ctx.db.get<{ report: string }>(`SELECT technical_report_json AS report FROM asset_revisions
        WHERE project_id=:project AND id=:revision`, { project: projectId, revision: cached.revisionId });
      const prior = parseJson<{ recipe?: unknown; engineVersion: string; slotDigest: string }>(stored?.report);
      if (!prior?.recipe || prior.engineVersion !== engine.version || prior.slotDigest !== slot.digest ||
          !registeredDelivery(ctx.db, projectId, cached)) {
        throw new DomainFailure("coverage_incomplete", "The cached delivery cannot be restored from a verified recipe.",
          { slotId: slot.id, reason: "invalid_stored_delivery" });
      }
      checkpoint = { recipe: prior.recipe, ...(choice && { engine: choice }) };
      part = change(part, { remote_state: "completed", processed_json: JSON.stringify(checkpoint) }, "slot.recipe_reused",
        { reason: "invalid_stored_delivery" });
    }
    const savedRecipe = getSharedRecipe(ctx.db, projectId, recipeKey);
    if (!checkpoint?.recipe && savedRecipe) {
      checkpoint = { recipe: savedRecipe, ...(choice && { engine: choice }) };
      part = change(part, { remote_state: "completed", processed_json: JSON.stringify(checkpoint) }, "slot.recipe_reused");
    }
    if (!checkpoint?.recipe) {
      await engine.preflight?.({ dataDir: ctx.config.paths.dataDir, signal });
      const modelRuns = slot.engine!.modelRuns;
      if (modelRuns > 0 && (execution?.production === "image" ? imageIdentity(execution) : activePlannerModel(execution)).fingerprint !== input.planner.fingerprint) {
        throw new DomainFailure("revision_conflict", tx("O modelo mudou desde a confirmação", "Model configuration changed since confirmation"));
      }
      ctx.queue.setStage(ctx.attempt, modelRuns > 0 ? "submit" : "process");
      const reservation = ctx.queue.fenced(ctx.attempt, () => {
        const limited = modelRuns && ctx.db.get<{ retry_at: string }>("SELECT retry_at FROM generation_backoff WHERE scope=:scope AND retry_at>:now",
          { scope, now: iso(ctx.clock.now()) });
        if (limited) {
          ctx.queue.updatePart(ctx.attempt, slot.id, { execution_state: "backoff", retry_at: limited.retry_at });
          return null;
        }
        const spent = submitted();
        const limit = input.modelRuns + ctx.job.additional_model_runs;
        if (spent + modelRuns > limit) throw new DomainFailure("budget_exceeded", "Model run budget exhausted",
          { reason: "model_run_budget_exhausted", slotId: slot.id, spent, limit });
        return change(part, { remote_state: modelRuns > 0 ? "sending" : "not_sent", error_json: null, execution_stage: "prepare",
          processed_json: JSON.stringify({ ...(choice && { engine: choice }) }) },
          "slot.started", { engine: loggedEngine, modelRuns, fallback: slot !== plannedSlot }, modelRuns);
      });
      if (!reservation) return null;
      part = reservation;
      try {
        const recipe = await withObservationFields({ slotId: slot.id }, () => measure("slot.prepare", () => engine.prepare(slot.spec, {
          dataDir: ctx.config.paths.dataDir, execution, locale: input.locale, signal,
          artReference: drawingReference(slot.spec, slot.engine?.stillArt
            ? slot.engine.stillArt.referencePack as typeof input.artReferences : input.artReferences), dependencies,
          saveFallbackRecipe(recipe) {
            ctx.checkpoint();
            const fallback = { recipe, ...(choice && { engine: choice }) };
            part = ctx.queue.fenced(ctx.attempt, () => ctx.queue.updatePart(ctx.attempt, part.part_key, {
              remote_state: "completed", processed_json: JSON.stringify(fallback),
            }));
            checkpoint = fallback;
            observe("slot.fallback_recipe_saved", { engine: loggedEngine });
          },
          ...(previousMetadata && { readPreviousMetadata: async () => JSON.parse(new TextDecoder().decode(await previousMetadata())) }),
          readDependencyMetadata,
        }), "worker", { engine: loggedEngine, modelRuns }));
        const prepared = voxel ? voxelCheckpoint(slot, recipe) : { recipe, ...(choice && { engine: choice }) };
        part = change(part, { remote_state: "completed", processed_json: JSON.stringify(prepared) }, "slot.recipe_saved");
        checkpoint = prepared;
      } catch (error) {
        ctx.checkpoint();
        if (checkpoint?.recipe) throw error;
        if (!(error instanceof DomainFailure)) throw modelRuns ? new DomainFailure("submission_uncertain", "Model submission outcome is unknown.", { slotId: slot.id }) : error;
        const ambiguous = modelRuns > 0 && (error.details?.submissionUnknown === true || error.code === "provider_unavailable"
          || (error.details?.providerStatus === 429 && error.details.submissionRejected !== true)
          || (error.code === "provider_rejected" && Number(error.details?.providerStatus) >= 500));
        if (ambiguous) {
          const issue = new DomainFailure("submission_uncertain", tx("Resultado da chamada do modelo é incerto", "The model call outcome is uncertain"),
            { slotId: slot.id, previousCode: error.code, ...(error.details?.failureKind ? {
              failureKind: error.details.failureKind, submissionAttempts: error.details.submissionAttempts,
              providerStatus: error.details.providerStatus, issues: error.details.issues } : {}) });
          throw issue;
        }
        if (modelRuns && error.details?.providerStatus === 429 && error.details?.submissionRejected === true) {
          const retryAt = iso(new Date(ctx.clock.now().getTime() + Math.max(1000, Number(error.details?.retryAfterMs) || 5000)));
          ctx.queue.fenced(ctx.attempt, () => {
            ctx.db.run(`INSERT INTO generation_backoff VALUES (:scope,:time) ON CONFLICT(scope)
              DO UPDATE SET retry_at=MAX(retry_at,excluded.retry_at)`, { scope, time: retryAt });
            change(part, { remote_state: "rejected", execution_state: "backoff", retry_at: retryAt }, "slot.backoff", { providerStatus: 429 });
          });
          return null;
        }
        ctx.queue.updatePart(ctx.attempt, part.part_key, { remote_state: "rejected" });
        throw error;
      }
    }

    ctx.checkpoint();
    ctx.queue.setStage(ctx.attempt, "process");
    ctx.queue.updatePart(ctx.attempt, slot.id, { execution_stage: "process" });
    const workDir = path.join(ctx.workDir, canonicalDigest(slot.id));
    await mkdir(workDir, { recursive: true });
    let image: Awaited<ReturnType<typeof engine.generate>>;
    let frameQuality: Awaited<ReturnType<typeof inspectActorFrames>>;
    let recipe = savedRecipe ?? checkpoint.recipe;
    const renderContext: RenderContext = {
      workDir, dataDir: ctx.config.paths.dataDir, stagingDir: ctx.config.paths.staging, signal, dependencies,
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
        measure("slot.render", async () => {
          const rendered = await engine.generate(recipe, slot.spec, renderContext);
          assertRenderedDelivery(slot, rendered);
          frameQuality=await inspectActorFrames(slot,rendered);
          return rendered;
        }, "worker", { engine: loggedEngine }));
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
        const reason = error.details?.reason;
        const retryNative = engine.id === "aseprite" && typeof reason === "string" &&
          ["aseprite_executable_missing", "aseprite_timeout", "aseprite_unavailable", "aseprite_process_exited", "aseprite_version_mismatch",
            "aseprite_operation_failed"].includes(reason);
        const retryVoxel = voxel && reason !== "voxel_quad_limit" && reason !== "voxel_view_budget" && reason !== "voxel_view_empty";
        change(part, { ...(!retryNative && !retryVoxel && { processed_json: null }), error_json: JSON.stringify(error.toJSON()) },
          "slot.qa_failed", { code: error.code, reason });
      }
      throw error;
    }
    ctx.checkpoint();
    const inspection = await withObservationFields({ slotId: slot.id }, () =>
      measure("slot.inspect", () => engine.inspect(image), "worker", { engine: loggedEngine }));
    const assessment=inspectStyle(slot.spec,image.png);
    const atlasStyle = voxel ? inspectStyle(slot.spec, image.auxiliary![0]!.png) : undefined;
    if(assessment && !voxel)image.metadata={...image.metadata,style:{...assessment,revisionId:plan.styleRevisionId}};
    const metadataBytes = image.metadata && new TextEncoder().encode(voxel ? canonicalJson(image.metadata) : JSON.stringify({
      version: 1, asset: slot.spec.key, type: slot.spec.production, variant: slot.spec.variant.key,
      size: [image.width, image.height], engine: engine.version, imageFile: `pixelforge-${slot.id.replaceAll(":", "-")}.png`,
      ...(image.auxiliary?.some(extra => extra.key === "layers") && { layersFile: `pixelforge-${slot.id.replaceAll(":", "-")}-layers.png` }),
      ...(isFarm && { styleRevisionId: plan.styleRevisionId, previousMapRevisionId: base?.revisionId,
        atlasFile: `pixelforge-${slot.id.replaceAll(":", "-")}-atlas.png`,
        layersFile: `pixelforge-${slot.id.replaceAll(":", "-")}-layers.png` }),
      ...(image.preview ? { preview: image.preview } : { pivot: image.pivot }), ...image.metadata,
    }));
    const extraBytes = (image.auxiliary?.reduce((total, raster) => total + raster.png.byteLength, 0) ?? 0) +
      (image.modelFiles?.reduce((total, file) => total + file.bytes.byteLength, 0) ?? 0) +
      (image.sourceFiles?.reduce((total, file) => total + file.bytes.byteLength, 0) ?? 0);
    const baseBytes = image.riggedMotion?.base.png.byteLength ?? 0;
    if (voxel) {
      signal.throwIfAborted();
      ctx.queue.assertCurrent(ctx.attempt);
    }
    if (publishedBytes() + image.png.byteLength + extraBytes + baseBytes + (metadataBytes?.byteLength ?? 0) > input.outputBytes) {
      throw new DomainFailure("budget_exceeded", tx("Limite de arquivos excedido", "Output byte budget exceeded"), { slotId: slot.id });
    }
    const blob = await stageProp({ ...ctx, workDir }, image.png, slot.digest);
    const metadata = metadataBytes && await ctx.blobs.putBytes(metadataBytes);
    const baseImage = image.riggedMotion && await ctx.blobs.putBytes(image.riggedMotion.base.png);
    const auxiliary = await Promise.all((image.auxiliary ?? []).map(async ({ key, png, width, height }) => ({
      key, width, height, stored: await ctx.blobs.putBytes(png),
    })));
    const sources = await Promise.all((image.sourceFiles ?? []).map(async ({ format, bytes }) => ({
      format, stored: await ctx.blobs.putBytes(bytes),
    })));
    const models = await Promise.all((image.modelFiles ?? []).map(async ({ format, bytes }) => ({
      format, stored: await ctx.blobs.putBytes(bytes),
    })));
    if (voxel && models.find(file => file.format === "voxel-recipe")?.stored.sha256 !== checkpoint.recipeDigest)
      throw new DomainFailure("validation_failed", "The rendered voxel recipe differs from the saved checkpoint.");
    signal.throwIfAborted();
    ctx.checkpoint();
    await verifyInputFiles(ctx, dependencies);
    ctx.queue.setStage(ctx.attempt, "publish");
    ctx.queue.updatePart(ctx.attempt, slot.id, { execution_stage: "publish" });
    const artifact = await withObservationFields({ slotId: slot.id }, () =>
      measure("slot.publish", () => ctx.queue.fenced(ctx.attempt, () => {
      assertBoundInputs(ctx, input, byId, dependencies, part.dependency_json);
      if (publishedBytes() + image.png.byteLength + extraBytes + baseBytes + (metadataBytes?.byteLength ?? 0) > input.outputBytes) {
        throw new DomainFailure("budget_exceeded", "Output byte budget exceeded", { slotId: slot.id });
      }
      const candidate = getCachedOutput(ctx.db, projectId, cacheKey);
      // Matching PNG bytes alone cannot authorize reuse of stale animation or file metadata.
      const existing = candidate?.sha256 === blob.sha256 && candidate.metadataSha256 === metadata?.sha256 &&
        candidate.width === image.width && candidate.height === image.height &&
        !deliveryMismatch(slot, candidate) && registeredDelivery(ctx.db, projectId, candidate, slot) &&
        (candidate.auxiliary?.length ?? 0) === auxiliary.length &&
        auxiliary.every(file => candidate.auxiliary?.some(saved => saved.key === file.key && saved.sha256 === file.stored.sha256)) &&
        (candidate.sourceFiles?.length ?? 0) === sources.length &&
        sources.every(file => candidate.sourceFiles?.some(saved => saved.format === file.format && saved.sha256 === file.stored.sha256)) &&
        (candidate.modelFiles?.length ?? 0) === models.length &&
        models.every(file => candidate.modelFiles?.some(saved => saved.format === file.format &&
          saved.sha256 === file.stored.sha256 && saved.bytes === file.stored.bytes)) ? candidate : null;
      if (candidate && !existing && candidate.revisionId !== cached?.revisionId) {
        throw new DomainFailure("revision_conflict", "Another revision was published while rendering.");
      }
      if (!existing && baseImage && image.riggedMotion && image.catalog) {
        image.catalog.payload = publishRiggedMotion(ctx, plan.styleRevisionId, image.riggedMotion, baseImage, image.catalog.payload).payload;
      }
      const result = existing ?? recordGeneratedProp(ctx, {
        name: (slot.spec.variant.key === "default" ? slot.spec.name : `${slot.spec.name} · ${slot.spec.variant.label}`).slice(0, 120),
        kind: slot.spec.production === "equipment" ? "gear" : "misc",
        itemKey: `prop-${(recipeKey ?? slot.digest).slice(0, 16)}`, size: slot.spec.size,
        role: slot.spec.production === "icon" ? "icon" : "world", state: slot.spec.variant.state ?? slot.spec.variant.key,
        styleRevisionId: plan.styleRevisionId, image, previous: cached ?? previous,
        inputRevisions: dependencies.map(item => item.revisionId),
        provenance: { planId: input.planId, slotId: slot.id, slotDigest: slot.digest, model: input.planner.id,
          engineVersion: engine.version, spec: slot.spec, recipe, recipeKey,
          dependencies: dependencies.map(item => item.revisionId), qa: { ...inspection, ...image.metadata, ...(frameQuality && {frameQuality}),
            ...(voxel && assessment && { style: { ...assessment, revisionId: plan.styleRevisionId }, atlasStyle }) } },
        result: choice?.visualCheck ? { visualReview: reviewSummary(recipe) } : {},
      }, blob, metadata, auxiliary, sources, models);
      if (voxel && !registeredDelivery(ctx.db, projectId, result, slot))
        throw new DomainFailure("validation_failed", "Incomplete voxel revision.", { reason: "invalid_stored_delivery" });
      canFit(result);
      ctx.db.run(`INSERT INTO asset_plan_outputs (project_id, digest, revision_id, output_json)
        VALUES (:project, :digest, :revision, :output) ON CONFLICT(project_id, digest) DO UPDATE
        SET revision_id = excluded.revision_id, output_json = excluded.output_json`,
        { project: projectId, digest: cacheKey, revision: result.revisionId, output: JSON.stringify(result) });
      const reason = choice?.visualCheck?.mode === "codex" && !existing ? reviewSummary(recipe)?.reason : undefined;
      const uncertain = reason && ["timeout", "unconfirmed", "interrupted"].includes(reason);
      change(part, { remote_state: uncertain ? "uncertain" : "completed", processed_json: JSON.stringify({ output: result }), accounted_bytes: artifactBytes(result) + (existing ? 0 : baseBytes), execution_state: "published", execution_stage: "publish", error_json: null },
        existing ? "slot.reused" : "slot.published", { revisionId: result.revisionId, sha256: result.sha256,
          ...(result.preview?.kind === "animation" && { frameCount: result.preview.frames.length }) });
      if (uncertain) event("slot.needs_attention", slot.id, { code: "submission_uncertain", reason: "visual_review" });
      if (voxel) ctx.queue.assertCurrent(ctx.attempt);
      return result;
    }), "worker", { engine: loggedEngine }));
    return artifact;
  }

  const output = await runProductionSlots(ctx, input, plan, execution, scope, slots, previousPlanId, produce);
  if (!output) return;
  // The approved source stays downloadable. Acknowledgement clears only the billing flag.
  // The scheduler reuses the published output and never calls the reviewer again.
  const pendingReview = ctx.queue.parts(ctx.job.id).find(part => part.remote_state === "uncertain" &&
    output.get(part.part_key)?.visualReview);
  if (pendingReview) {
    ctx.queue.needsAttention(ctx.attempt, new DomainFailure("submission_uncertain", "Visual review charge unknown. The approved original is available.",
      { slotId: pendingReview.part_key, reason: "visual_review" }));
    return;
  }
  const spent = submitted();
  const outputBytes = publishedBytes();
  ctx.queue.succeed(ctx.attempt, () => {
    event("run.completed", undefined, { completed: input.slots.length, modelRuns: spent, outputBytes });
    return { planId: input.planId, digest: input.digest, artifacts: input.slots.map(slotId => ({ slotId, ...output.get(slotId)! })),
      modelRuns: spent, outputBytes };
  });
}

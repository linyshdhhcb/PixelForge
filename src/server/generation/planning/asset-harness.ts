import {characterVariants} from "@/contracts/character-presets";
import { activeShader } from "../engines/plugins/shader";
import { pinShader } from "../engines/plugins/adapter";
import { pinMotion } from "../engines/motion/engine";
import { pinStill } from "../engines/still-art/composition";
import { estimateProduction } from "../production-cache";
import { z } from "zod";
import { ProjectAssetIntent, type AssetIntent, type EngineChoice, type PlanBrief, type PlanIR, type PlanSlot, type PlanSubmission, type SlotOutput } from "@/contracts/asset-plan";
import { Id } from "@/contracts/common";
import { PROP_LOCALES } from "@/contracts/static-prop";
import { planProjectInventory, type AssetInventory } from "@/agent/project-inventory";
import { directVoxelPlan } from "@/agent/asset-director";
import { assetPlanningSkillVersions } from "@/agent/asset-planning-skills";
import {modelStyle} from "@/domain/production/style-guide";
import { selectedReferencePack } from "@/agent/pixelbolt-references";
import { previousReferencePack, validatedReferencePack, curatedReferencePack, isCatalogEdition, type CatalogEdition } from "@/agent/reference-edition";
import { activePlannerModel } from "@/agent/pi-session";
import { changedSlots, compilePlan, PlanProblem, voxelStyleConflict } from "@/domain/production/compile-plan";
import { canonicalDigest } from "@/domain/canonical-json";
import { tx } from "@/i18n/locales";
import { getProject, getStyleRevision } from "../../catalog/catalog";
import type { Db } from "../../db/connection";
import { DomainFailure } from "../../errors";
import { addObservationFields, currentObservation, measure, observe, runObserved } from "../../observability";
import { jobView } from "../../services";
import type { Studio } from "../../studio";
import { iso, newId, parseJson } from "../../util";
import { engineCandidates, lockedEngine, requestedPixelEngine, routeEngine } from "../engines/registry";
import { checkAseprite } from "../engines/aseprite/runtime";
import { executionById, freezeExecution } from "../../runtime-settings";
import { imageIdentity, imageRoute } from "../engines/image-engine";
import { withAgentReplyScope } from "../agent-replies";
import { assertVoxelAccess } from "../../voxel-access";
import { assertVoxelBrief } from "./voxel-brief";

export const AssetRunRequest = z.strictObject({
  type: z.literal("asset-plan/1"), planId: Id, digest: z.string().length(64), slots: z.array(Id).min(1).max(24),
  modelRuns: z.number().int().min(0).max(24),
  outputBytes: z.number().int().min(1024).max(16 * 1024 * 1024),
  locale: z.enum(PROP_LOCALES),
  planner: z.strictObject({ id: z.string(), fingerprint: z.string().length(64) }),
  artReferences: z.union([z.enum([previousReferencePack, validatedReferencePack, curatedReferencePack]),
    z.custom<CatalogEdition>(isCatalogEdition)]).optional(),
  executionId: z.string().length(64).optional(),
  batchId: Id.optional(),
  upstreamOrdinals: z.record(Id, z.number().int().nonnegative()).optional(),
  upstreamJobs: z.record(Id, Id).optional(),
});
export type AssetRunRequest = z.infer<typeof AssetRunRequest>;

export function lookupAssetPlan(db: Db, projectId: string, planId: string) {
  const row = db.get<{ plan_json: string; previous_id: string | null; locale: PlanBrief["locale"]; model_id: string | null; model_fingerprint: string | null; execution_id: string | null; trace_id: string | null }>(
    "SELECT plan_json, previous_id, locale, model_id, model_fingerprint, execution_id, trace_id FROM asset_plans WHERE id = :id AND project_id = :project",
    { id: planId, project: projectId },
  );
  if (!row) throw new DomainFailure("not_found", tx("Plano não encontrado neste projeto", "Asset plan not found in this project"));
  return {
    plan: JSON.parse(row.plan_json) as PlanIR, previousPlanId: row.previous_id, locale: row.locale,
    executionId: row.execution_id, traceId: row.trace_id,
    planner: row.model_id && row.model_fingerprint ? { id: row.model_id, fingerprint: row.model_fingerprint } : null,
  };
}

type PlanView = { planId: string; traceId: string; plan: PlanIR; model: string | null; changes: ReturnType<typeof changedSlots> | null };
type PlanOptions = {
  inventory?: AssetInventory;
  targetKey?: string;
  styleRevisionId: string;
  executionId: string;
  replanKeys?: ReadonlySet<string>;
  attach(view: PlanView): void;
};

export function createAssetPlan(studio: Studio, projectId: string, brief: PlanBrief, intentInput?: unknown, publicProxy = false, activityId?: string, options?: PlanOptions) {
  const project = getProject(studio.db, projectId);
  const planId = newId("apn");
  const run = () => withAgentReplyScope({ db: studio.db, clock: studio.clock, projectId, planId, activityId }, () =>
    measure("plan.create", () => persistAssetPlan(studio, project, planId, brief, intentInput, publicProxy, options),
      "agent", { executor: intentInput === undefined ? undefined : "structured" }));
  if (!currentObservation()) return runObserved(studio.telemetry, "agent", { projectId, planId }, run);
  addObservationFields({ projectId, planId });
  return run();
}

async function persistAssetPlan(studio: Studio, project: ReturnType<typeof getProject>, planId: string,
    brief: PlanBrief, intentInput: unknown, publicProxy: boolean, options?: PlanOptions): Promise<PlanView> {
  const projectId = project.id;
  const styleRevisionId = options?.styleRevisionId ?? project.activeStyleRevisionId;
  if (!styleRevisionId) throw new DomainFailure("validation_failed", tx("O projeto precisa de um estilo ativo", "The project needs an active style"));
  const style = getStyleRevision(studio.db, projectId, styleRevisionId);
  const preceding = brief.previousPlanId ? lookupAssetPlan(studio.db, projectId, brief.previousPlanId) : undefined;
  const previous = preceding?.plan;
  const production = options ? executionById(studio, options.executionId, publicProxy).production :
    brief.productionMode ?? (preceding?.executionId ? executionById(studio, preceding.executionId, publicProxy).production : "agent");
  assertVoxelBrief(brief, publicProxy, !options, production, !!(options?.targetKey || options?.inventory || options?.replanKeys));
  if (previous && Boolean(brief.voxel) !== previous.slots.some(slot => !!slot.spec.voxel)) {
    throw new DomainFailure("validation_failed", "Keep the previous delivery mode or start a new plan.", { reason: "voxel_delivery" });
  }
  if (brief.voxel && intentInput === undefined && voxelStyleConflict(style.payload, brief.palette)) {
    throw new DomainFailure("validation_failed", "Voxel delivery needs at least two available colours and compatible style locks.",
      { reason: "voxel_style" });
  }
  const frozen = options
    ? { id: options.executionId, execution: executionById(studio, options.executionId, publicProxy) }
    : freezeExecution(studio, production, publicProxy, project.pixelEnginePreference, !!brief.characterPreset, !!brief.voxel);
  if(brief.characterPreset){
    if(previous || options?.targetKey || options?.inventory || intentInput!==undefined || brief.prompt.length>300 ||
      production!=="agent" || frozen.execution.pixelEnginePreference!=="pixelbolt" || !frozen.execution.visualCheck?.reviewer)
      throw new DomainFailure("validation_failed","Expected one new PixelBolt character description (1–300 characters).");
    intentInput={summary:brief.prompt.slice(0,240),assets:[{
      key:"hero",name:brief.locale==="zh-CN"?"主角":"Hero",description:brief.prompt,
      profile:"character",production:"npc",size:64,
      variants:characterVariants(brief.characterPreset),
    }]};
  }
  if (production === "image") imageIdentity(frozen.execution);
  const asepriteReady = !brief.voxel && frozen.execution.pixelEnginePreference === "aseprite" && (await checkAseprite(studio.config.paths.staging)).available;
  const keepSnapshot = !!brief.voxel || intentInput === undefined || frozen.execution.agent.mode === "local" ||
    Boolean(frozen.execution.chat?.modelId) || production === "image";
  const shader = !brief.voxel && production === "agent" && !publicProxy
    ? await activeShader(studio.config.paths.dataDir, projectId) : null;
  const directed = process.env.PIXELFORGE_DIRECTED_MOTION === "1";
  const structured = process.env.PIXELFORGE_STRUCTURED_STILLS === "1";
  const pinDrawing = (choice: import("@/contracts/asset-plan").EngineChoice | null, spec: import("@/contracts/asset-plan").AssetSpec) =>
    spec.character ? choice : directed && spec.form === "clip" ? pinMotion(choice, spec) : structured ? pinStill(choice, spec, {
      lightFrom: style.payload.lighting.lightFrom, styleDigest: style.payloadDigest,
      references: style.payload.references.map(r => r.revisionId),
      referencePack: selectedReferencePack(frozen.execution),
    }) : choice;
  const pin = (choice: EngineChoice | null, spec: import("@/contracts/asset-plan").AssetSpec): EngineChoice | null => {
    if (spec.voxel) return choice;
    if(spec.character?.role==="identity"){
      const visual=frozen.execution.visualCheck;
      if(!choice||!visual?.engines.includes("pixelbolt")||!visual.reviewer)return null;
      return {...choice,configurationHash:canonicalDigest(visual.reviewer)};
    }
    const pinned = pinShader(pinDrawing(choice, spec), spec, shader);
    const check = frozen.execution.visualCheck;
    if (!pinned || !check?.engines.includes(pinned.id) || spec.profile !== "prop" ||
        (!pinned.stillArt && !pinned.motionArt)) return pinned;
    // Resolve the non-reviewing base so a candidate never triggers two visual calls.
    const plain = pinDrawing(routeEngine(spec, frozen.execution.pixelEnginePreference, asepriteReady), spec);
    if (!plain || plain.id !== pinned.id) return pinned;
    return { ...plain, version: plain.version + "+look.1", configurationHash: canonicalDigest(check),
      visualCheck: { version: "visual/1", baseVersion: plain.version, mode: check.reviewer ? "codex" : "technical" },
      modelRuns: plain.modelRuns + Number(!!check.reviewer) };
  };
  const compile = (intent: AssetIntent, projectScope?: PlanIR["projectScope"], unresolvedAssets?: ReadonlySet<string>) => compilePlan({
    voxel: brief.voxel,
    characterIdentity: !brief.voxel && production==="agent" && (!!brief.characterPreset || process.env.PIXELFORGE_CHARACTER_IDENTITY==="1")&& frozen.execution.pixelEnginePreference!=="aseprite"&& !!frozen.execution.visualCheck?.reviewer && frozen.execution.visualCheck.engines.includes("pixelbolt"),
    intent, style: { id: style.id, digest: style.payloadDigest, palette: style.payload.palette,payload:style.payload },
    palette: brief.palette, locale: brief.locale, budget: brief.budget,
    route: production === "image" ? imageRoute : spec => pin(routeEngine(spec, frozen.execution.pixelEnginePreference, asepriteReady, frozen.execution.asepriteReview), spec),
    candidates: production === "image" ? undefined : spec => engineCandidates(spec, frozen.execution.pixelEnginePreference, asepriteReady, frozen.execution.asepriteReview).map(e => pin(e, spec)!),
    requestedPixelEngine: production === "image" ? undefined : spec => requestedPixelEngine(spec, frozen.execution.pixelEnginePreference),
    projectScope, unresolvedAssets,
    planningSkills: intentInput === undefined ? brief.voxel ? [{ id: "voxel-intent", version: 1 }] : assetPlanningSkillVersions : undefined,
  });
  let replanKeys = options?.replanKeys;
  if (previous && replanKeys?.size) {
    // A routing or compiler fix can unblock saved specs without another model call.
    const unresolved = new Set(previous.slots.filter(slot => slot.blockedBy.includes("planning_incomplete")).map(slot => slot.spec.key));
    try {
      const checked = compile(previous.intent, previous.projectScope, unresolved);
      const required = new Set<string>();
      const blocked = new Set<string>();
      for (const slot of checked.slots) {
        if (slot.requirement !== "required") continue;
        required.add(slot.spec.key);
        if (!slot.engine || slot.blockedBy.length) blocked.add(slot.spec.key);
      }
      const remaining = new Set([...replanKeys].filter(key => !required.has(key) || blocked.has(key)));
      if (remaining.size < replanKeys.size) observe("plan.recompiled", { affected: replanKeys.size - remaining.size, outcome: "ok" });
      replanKeys = remaining;
    } catch (error) {
      if (!(error instanceof PlanProblem)) throw error;
    }
  }
  let inventory = options?.inventory;
  if (previous && options?.targetKey) {
    // Freeze the target and its transitive dependencies. Only the target goes back to the planner.
    const byKey = new Map(previous.intent.assets.map(asset => [asset.key, asset]));
    const keys = new Set([options.targetKey]);
    for (const key of keys) for (const dependency of byKey.get(key)?.dependsOn ?? []) keys.add(dependency);
    inventory = {
      shared: brief.prompt,
      entries: previous.intent.assets.filter(asset => keys.has(asset.key)).map(asset => ({
        key: asset.key, name: asset.name, unit: asset.unit ?? asset.name.slice(0, 64),
        brief: asset.key === options.targetKey ? brief.prompt : asset.description, dependsOn: asset.dependsOn,
      })),
    };
    replanKeys = new Set([options.targetKey]);
  }
  // On an unchanged, fully blocked brief, a repaired route can unlock the validated intent
  // without another model call. Never reuse a partial plan or swallow a user edit.
  const required = previous?.slots.filter(slot => slot.requirement === "required");
  const retryRouting = previous && options && !inventory && !replanKeys && intentInput === undefined &&
    previous.styleRevisionId === style.id && preceding?.locale === brief.locale && required?.length &&
    required.every(slot => slot.blockedBy.length && slot.blockedBy.every(reason =>
      reason === "capability_unavailable" || reason === "dependency_unavailable")) &&
    studio.db.get("SELECT 1 FROM asset_plans WHERE project_id = :p AND id = :id AND prompt = :prompt",
      { p: projectId, id: brief.previousPlanId!, prompt: brief.prompt });
  const recovered = retryRouting ? compile(previous.intent, previous.projectScope) : undefined;
  const reusable = recovered && recovered.slots.some(slot => slot.requirement === "required") &&
    recovered.slots.every(slot => slot.requirement !== "required" || (slot.engine && !slot.blockedBy.length));
  if (reusable) observe("plan.recompiled", { affected: required?.length, outcome: "ok" });
  const planned = reusable
    ? { value: recovered.intent, projectScope: recovered.projectScope, unresolvedAssets: undefined, model: preceding?.planner }
    : intentInput === undefined && brief.voxel
    ? await measure("plan.inventory", () => directVoxelPlan(brief, modelStyle(style.payload), studio.config.paths.dataDir,
      frozen.execution, previous?.intent), "agent", { executor: "voxel" })
    : intentInput === undefined
    ? await measure("plan.inventory", () => planProjectInventory(brief, modelStyle(style.payload), studio.config.paths.dataDir,
      frozen.execution, previous?.intent, inventory, replanKeys), "agent")
    : { value: ProjectAssetIntent.parse(intentInput), model: null, projectScope: undefined, unresolvedAssets: undefined };
  if (previous && options?.targetKey) {
    // A focused planner call is a patch, not a replacement inventory. Do not
    // rename retained dependencies or lose unrelated assets on the next turn.
    const target = planned.value.assets.find(asset => asset.key === options.targetKey);
    if (!target) throw new DomainFailure("coverage_incomplete", "The planner omitted the selected asset.");
    const assets = previous.intent.assets.map(asset => asset.key === target.key ? { ...target, unit: asset.unit } : asset);
    planned.value = { ...planned.value, assets };
    if (planned.projectScope) planned.projectScope.assetCount = previous.projectScope?.assetCount ?? assets.length;
  }
  let plan: PlanIR;
  try {
    plan = await measure("plan.compile", () => reusable ? recovered : compile(planned.value, planned.projectScope, planned.unresolvedAssets), "agent");
  } catch (error) {
    if (!(error instanceof PlanProblem)) throw error;
    if (error.reason === "too_many_slots") throw new DomainFailure("budget_exceeded", "The project exceeds the project variant limit.");
    if (error.reason.startsWith("voxel_")) throw new DomainFailure("validation_failed",
      "Select voxel mode for one static prop or scenery object with a compatible size, palette and style.", { reason: error.reason });
    throw new DomainFailure("validation_failed", tx("O plano tem dependências ou variantes inválidas", "Plan contains invalid dependencies or variants"),
      { reason: error.reason, key: error.key });
  }
  const traceId = currentObservation()!.fields.traceId;
  const planner = planned.model ?? (replanKeys?.size === 0 ? preceding?.planner : undefined);
  const view = { planId, traceId, plan, model: planner?.id ?? null, changes: previous ? changedSlots(previous, plan) : null };
  studio.db.transaction(() => {
    studio.db.run(`INSERT INTO asset_plans (id, project_id, style_revision_id, previous_id, locale, model_id, model_fingerprint, plan_json, created_at, prompt, execution_id, trace_id)
      VALUES (:id, :project, :style, :previous, :locale, :model, :fingerprint, :plan, :now, :prompt, :execution, :trace)`,
      { id: planId, project: projectId, style: style.id, previous: brief.previousPlanId ?? null,
        locale: brief.locale, model: planner?.id ?? null, fingerprint: planner?.fingerprint ?? null,
        plan: JSON.stringify(plan), now: iso(studio.clock.now()), prompt: brief.prompt, execution: keepSnapshot ? frozen.id : null, trace: traceId });
    options?.attach(view);
  });
  return view;
}

export function readProjectWorkspace(db: Db, projectId: string) {
  const project = getProject(db, projectId);
  const latest = db.get<{ id: string; prompt: string | null }>(
    "SELECT id, prompt FROM asset_plans WHERE project_id = :project ORDER BY created_at DESC, rowid DESC LIMIT 1", { project: projectId });
  const saved = latest ? lookupAssetPlan(db, projectId, latest.id) : null;
  const plan = latest && saved ? { planId: latest.id, plan: saved.plan, model: saved.planner?.id ?? null, prompt: latest.prompt,
    changes: saved.previousPlanId ? changedSlots(lookupAssetPlan(db, projectId, saved.previousPlanId).plan, saved.plan) : null } : null;
  const runs = db.all<{ id: string; state: string; created_at: string; plan_id: string | null; kind: string | null }>(
    `SELECT id, state, created_at, json_extract(request_json, '$.planId') AS plan_id, json_extract(request_json, '$.type') AS kind
     FROM jobs WHERE project_id = :project AND kind = 'generation'
     AND COALESCE(json_extract(request_json, '$.type'), '') NOT IN ('workspace-revision/1', 'workspace-creation/1','revision-set/1')
     ORDER BY created_at DESC, rowid DESC LIMIT 20`, { project: projectId },
  ).map(row => ({ id: row.id, state: row.state, createdAt: row.created_at, planId: row.plan_id,
    statusUrl: `/api/v1/projects/${projectId}/${row.kind === "asset-plan/1" ? "generation/asset-runs" : "jobs"}/${row.id}` }));
  return { project, plan, runs };
}

export function addRunEvent(db: Db, jobId: string, now: string, kind: string, slotId?: string, details?: unknown) {
  db.run("INSERT INTO asset_plan_events (job_id, kind, slot_id, details_json, created_at) VALUES (:job, :kind, :slot, :details, :now)",
    { job: jobId, kind, slot: slotId ?? null, details: details === undefined ? null : JSON.stringify(details), now });
}

export function resolvePlanSelection(db: Db, projectId: string, input: PlanSubmission, upstreamJobs: Readonly<Record<string, string | number>> = {}) {
  const view = lookupAssetPlan(db, projectId, input.planId);
  const { plan } = view;
  if (plan.digest !== input.digest) throw new DomainFailure("revision_conflict", tx("Confirme a versão atual do plano", "Confirm the current plan revision"));
  const byId = new Map(plan.slots.map(slot => [slot.id, slot]));
  const selected = new Set<string>();

  function include(id: string) {
    if (selected.has(id) || Object.hasOwn(upstreamJobs, id)) return;
    const slot = byId.get(id);
    if (!slot || slot.requirement === "excluded" || slot.blockedBy.length || !slot.engine) {
      throw new DomainFailure("capability_missing", tx("Variante indisponível", "Selected variant is unavailable"), { slotId: id, reasons: slot?.blockedBy });
    }
    if (!lockedEngine(slot.engine, slot.spec)) {
      throw new DomainFailure("capability_missing", tx("Crie um novo plano de geração por agente", "Replan with an Agent-authored geometry engine"),
        { slotId: id, reason: "agent_geometry_required" });
    }
    selected.add(id);
    slot.dependencies.forEach(include);
  }
  input.slotIds.forEach(include);
  const slots = plan.slots.filter(slot => selected.has(slot.id));
  return { view, slots };
}

export function requestPlanRun(studio: Studio, projectId: string, input: PlanSubmission, idempotencyKey: string, publicProxy = false,
    options?: { batchId?: string; upstreamOrdinals?: Record<string, number>; upstreamJobs: Record<string, string>; outputBytes: number; traceId: string }) {
  const { view, slots } = resolvePlanSelection(studio.db, projectId, input, { ...options?.upstreamOrdinals, ...options?.upstreamJobs });
  if (slots.some(slot => slot.spec.voxel || slot.spec.production === "voxel-static")) assertVoxelAccess(publicProxy, !options?.batchId);
  const { plan } = view;
  const traceId = options?.traceId ?? view.traceId;
  addObservationFields({ projectId, planId: input.planId, ...(traceId && { traceId }) });
  const modelRuns = input.modelRuns ?? plan.budget.maxModelRuns;
  const execution = view.executionId ? executionById(studio, view.executionId, publicProxy) : undefined;
  const planner = execution?.production === "image" ? imageIdentity(execution) : activePlannerModel(execution);
  if (!execution && view.planner && view.planner.fingerprint !== planner.fingerprint) {
    throw new DomainFailure("revision_conflict", tx("O modelo mudou desde o planejamento", "The model changed after this plan was created"));
  }
  const request: AssetRunRequest = { type: "asset-plan/1", planId: input.planId, digest: plan.digest,
    artReferences: selectedReferencePack(execution),
    slots: slots.map(slot => slot.id), modelRuns, outputBytes: options?.outputBytes ?? plan.budget.maxOutputBytes, locale: view.locale, planner,
    ...(view.executionId && { executionId: view.executionId }), ...(options && { upstreamJobs: options.upstreamJobs, upstreamOrdinals: options.upstreamOrdinals, batchId: options.batchId }) };

  const result = studio.queue.enqueue({ projectId, kind: "generation", request, idempotencyKey, traceId: traceId ?? undefined,
    apply: jobId => {
      const { modelEstimate, byteEstimate } = estimateProduction(studio.db, projectId, plan, view.previousPlanId, request, slots);
      if (modelRuns > plan.budget.maxModelRuns || modelEstimate > modelRuns || slots.length > plan.budget.maxVariants ||
          byteEstimate > request.outputBytes || request.outputBytes > plan.budget.maxOutputBytes) {
        throw new DomainFailure("budget_exceeded", tx("A seleção excede o orçamento do plano", "Selected work exceeds the plan budget"),
          { modelEstimate, byteEstimate, variants: slots.length, budget: plan.budget });
      }
      addRunEvent(studio.db, jobId, iso(studio.clock.now()), "plan.confirmed", undefined,
        { planId: input.planId, digest: plan.digest, selected: request.slots, reservedModelRuns: modelRuns, reservedBytes: request.outputBytes });
    },
  });
  if (result.created) {
    const attributes = { slots: slots.length, modelRuns, outputBytes: request.outputBytes };
    if (currentObservation()) observe("plan.confirmed", attributes);
    else studio.telemetry.write("system", "plan.confirmed", { projectId, planId: input.planId, jobId: result.job.id, traceId: result.job.trace_id! }, attributes);
  }
  return result;
}

export type SlotCheckpoint = { output?: SlotOutput; recipe?: unknown; engine?: EngineChoice };
export type RunEvent = { seq: number; jobId?: string; kind: string; slotId: string | null; details: unknown; createdAt: string };

export function readRun(studio: Studio, projectId: string, jobId: string, after?: number) {
  const job = studio.queue.getForProject(projectId, jobId);
  const request = AssetRunRequest.safeParse(parseJson(job.request_json));
  if (!request.success) throw new DomainFailure("not_found", tx("Execução de plano não encontrada", "Asset plan run not found"));
  const parts = new Map(studio.queue.parts(jobId).map(part => [part.part_key, part]));
  const { plan } = lookupAssetPlan(studio.db, projectId, request.data.planId);
  const slotsById = new Map(plan.slots.map(slot => [slot.id, slot]));
  const rows = studio.db.all<{ seq: number; kind: string; slot_id: string | null; details_json: string | null; created_at: string }>(
    after === undefined
      ? "SELECT * FROM (SELECT * FROM asset_plan_events WHERE job_id = :job ORDER BY seq DESC LIMIT 100) ORDER BY seq"
      : "SELECT * FROM asset_plan_events WHERE job_id = :job AND seq > :after ORDER BY seq LIMIT 100",
    after === undefined ? { job: jobId } : { job: jobId, after },
  );
  const events: RunEvent[] = rows.map(row => ({ seq: row.seq, kind: row.kind, slotId: row.slot_id, details: parseJson(row.details_json), createdAt: row.created_at }));
  return {
    job: jobView(studio, job), planId: request.data.planId, events,
    slots: request.data.slots.map(id => {
      const part = parts.get(id);
      const checkpoint = part?.error_json ? null : parseJson<SlotCheckpoint>(part?.processed_json);
      const spec = slotsById.get(id)?.spec;
      const variant = spec?.variant;
      const motion = spec?.profile === "character" && variant?.action && variant.direction && !variant.expression
        ? { assetKey: spec.key, direction: variant.direction, action: variant.action } : undefined;
      return { id, name: spec?.name ?? id, label: variant?.label ?? id, assetKey: spec?.key, profile: spec?.profile,
        direction: variant?.direction, action: variant?.action, motion, effectStage: variant?.effectStage,
        stage: part?.execution_stage ?? null, waitingFor: part?.wait_for ?? null, dependencies: parseJson(part?.dependency_json),
        executionState: checkpoint?.output ? "published" : job.state === "cancelled" ? "cancelled" :
          part?.execution_state ?? (part?.remote_state === "uncertain" ? "uncertain" : part?.error_json ? "failed" :
          job.state === "running" && part?.remote_state === "sending" ? "running" : "ready"),
        artifact: checkpoint?.output ?? null, error: parseJson(part?.error_json), remoteState: part?.remote_state ?? "not_sent" };
    }),
    digest: canonicalDigest({ plan: plan.digest, selection: request.data.slots }),
  };
}

import {compileWorkflow} from "@/domain/production/workflow";
export function runWorkflow(studio:Studio, projectId:string, input:{planId:string;digest:string;root:string;extra:string[]},proxy:boolean){
  const {db,clock}=studio;
  return db.transaction(()=>{
    const {plan}=lookupAssetPlan(db,projectId,input.planId);
    const graph=compileWorkflow(plan,input.root,input.extra);
    if(!graph||plan.digest!==input.digest)throw new DomainFailure("validation_failed","Invalid workflow");
    const digest=canonicalDigest({workflow:1,input});
    const planId="apn_"+canonicalDigest({projectId,digest}).slice(0,24);
    const slots=graph.slots.map(s=>graph.affected.includes(s.id)?{...s,digest:canonicalDigest({digest,slot:s.digest})}:s);
    db.run(`INSERT INTO asset_plans (id,project_id,style_revision_id,previous_id,locale,model_id,model_fingerprint,plan_json,created_at,prompt,execution_id,trace_id)
      SELECT :id,project_id,style_revision_id,id,locale,model_id,model_fingerprint,:body,:now,prompt,execution_id,trace_id FROM asset_plans
      WHERE id=:old AND project_id=:p ON CONFLICT(id) DO NOTHING`,
      {id:planId,p:projectId,old:input.planId,body:JSON.stringify({...plan,digest,slots}),now:iso(clock.now())});
    const {job}=requestPlanRun(studio,projectId,{planId,digest,slotIds:graph.affected,modelRuns:graph.calls},"workflow:"+planId,proxy);
    return {planId,jobId:job.id};
  });
}

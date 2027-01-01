import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { ErrorCode, JobKind, JobStage, JobState } from "@/contracts/job";
import { tracePattern, type Diagnostics, type EventFields, type LogFilter, type Observation, type ObservationPage, type TimingSummary } from "@/contracts/observability";
import type { Db, Params } from "./db/connection";
import { diagnosticPath, drawingReasons, submissionFailures } from "@/contracts/submission-diagnostics";
import { DomainFailure } from "./errors";
import { type Clock, iso } from "./util";

const names = [
  "release.home_submitted", "release.inventory_saved", "release.production_started", "release.group_claimed", "release.group_planned", "release.group_enqueued",
  "release.group_failed", "release.group_requeued", "release.art_reviewed", "release.export_queued", "release.export_blocked",
  "plan.inventory_rejected",
  "project.receipt", "project.renamed", "project.pixel_engine_changed", "project.deleted", "project.cleanup_failed", "workspace.summary",
  "api.request", "api.started", "api.stopped", "api.listener_failed", "plan.create", "plan.inventory", "plan.inventory_selected", "plan.inventory_group", "plan.animation_required", "plan.delivery_mismatch", "plan.compile", "plan.recompiled", "model.session", "model.request", "model.acp_prompt", "model.acp_timeout",
  "model.submission_rejected", "model.list", "agent.probe", "agent.reply_write_failed", "job.enqueued", "job.started", "job.finished", "job.failed", "job.cancel_requested", "job.retry_requested", "job.retry_blocked",
  "job.lease_lost", "job.recovered", "job.cancelled", "job.status_write_failed", "worker.started", "worker.stopped", "worker.loop_failed", "worker.shutdown",
  "plan.confirmed", "slot.started", "slot.recipe_saved", "slot.fallback_recipe_saved", "slot.recipe_reused", "slot.reused", "character.library_read", "character.layers_download", "slot.turn_repair", "slot.art_inspected", "voxel.layers", "slot.qa_failed", "slot.published",
  "visual.review", "visual.trial", "visual.decision", "slot.correcting", "slot.corrected", "slot.reviewing", "slot.refining", "slot.refined", "slot.review_kept", "slot.review_unavailable", "slot.loop_adjusted",
  "aseprite.probe", "aseprite.cleanup_failed", "aseprite.visual_review", "aseprite.visual_patch",
  "slot.acquired", "slot.released", "slot.waiting", "slot.backoff", "slot.failed", "slot.needs_attention", "run.completed", "slot.prepare", "shader.execute", "slot.render", "slot.inspect", "slot.publish", "qa.inspect", "qa.repair_scope",
  "qa.repair_queued", "revision.dependencies", "library.search", "asset.download", "export.download", "export.confirmed", "export.preflight",
  "starter.open", "starter.download", "recipe.open", "recipe.copy", "recipe.export", "recipe.import",
  "reference.preview", "reference.derive", "reference.voxel", "reference.voxelPreview",
  "pixelProject.read", "pixelProject.saved", "scene.read", "scene.prepared", "set.requested", "set.planned", "set.ready", "set.registered", "set.reused", "set.activated", "set.downloaded",
  "style.locks", "style.published", "style.inspected", "revision.planned", "revision.candidate", "revision.reviewed", "batch.preview", "batch.confirmed", "batch.changed", "batch.progress",
] as const;
export type EventName = typeof names[number];
const allowedNames = new Set<string>(names);
type Source = Observation["source"];
type Level = Observation["level"];
type Attributes = Record<string, unknown>;

const numbers = new Set(["references","version","partial","visible","outOfPalette","operations", "protectedPixels", "changedPixels", "expected", "listed", "draftsReviewed", "submissionAttempts", "frameIndex", "operationIndex", "httpStatus", "modelRuns", "libraryInitialMatches", "libraryLookupMatches", "outputBytes", "inputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens",
  "turns", "attempt", "queueMs", "executionDurationMs", "slots", "group", "frameCount", "affected", "findings", "size", "port", "removed", "completed", "providerStatus", "resultAcceptedMs", "ready", "running", "waiting", "blocked", "failed", "peak"]);
const flags = new Set(["created", "fallback", "historical", "requeued", "uncertain", "scoped", "enabled", "groupSkills", "artReferences"]);
const codes = new Set(["started", "ok", "failed", "aborted", "skipped", "passed", "blocked", "cancelled", "unknown", "needs_attention"]);
const errors = new Set([
  ...ErrorCode.options, "authentication_required", "forbidden_origin", "forbidden_host",
  "payload_too_large", "invalid_cursor", "invalid_idempotency_key", "unsupported_image", "invalid_image_format", "invalid_file_checksum", "invalid_animation_export",
  "unsupported_media", "storage_full", "cancelled", "rate_limited", "invalid_log_filter", "method_not_allowed",
]);
const enumFields: Record<string, Set<string>> = {
  correction: new Set(["loop", "bounds", "points", "shapes", "timing", "motion", "truncated", "structure"]),
  failureKind: new Set(submissionFailures),
  drawingReason: new Set(drawingReasons),
  issueCode: new Set(["custom", "invalid_type", "invalid_union", "invalid_value", "invalid_format", "unrecognized_keys", "too_big", "too_small",
    "not_multiple_of", "invalid_key", "invalid_element", "tool_schema", "malformed_arguments", "truncated_arguments"]),
  method: new Set(["GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"]),
  kind: new Set(JobKind.options),
  outcome: codes,
  state: new Set(JobState.options),
  stage: new Set(JobStage.options),
  provider: new Set(["deepseek", "openai", "compatible", "local", "acp"]),
  executor: new Set(["pi", "acp", "image", "structured", "builtin", "local", "voxel"]),
  exportProfile: new Set(["portable-v1", "godot-v1", "godot-scene-v1"]),
  format: new Set(["png", "webp", "jpeg", "svg", "json", "gif", "zip", "aseprite", "glb", "vox", "voxel-zip"]),
  preference: new Set(["auto", "pixelbolt", "aseprite"]),
  reason: new Set(["edit_invalid","edit_conflict","edit_boundary_drift","edit_locked_part","edit_no_local_change","edit_layer_drift","edit_peak_unverified","stale_attempt", "heartbeat", "loop", "migration", "shutdown", "forced", "lease_expired", "dependency", "capacity", "rate_limit", "idle", "deadline", "numbered_list", "checklist", "outline", "release_inventory", "model_run_budget_exhausted",
    "planning_incomplete", "capability_unavailable", "unsupported_size", "unsupported_dimensions", "style_conflict", "dependency_unavailable",
    "voxel_delivery", "voxel_multiple", "voxel_animated", "voxel_unsupported", "voxel_budget", "voxel_style", "voxel_opt_in",
    "voxel_vox_mismatch", "voxel_glb_mismatch", "voxel_recipe_mismatch", "voxel_detached", "voxel_quad_limit", "voxel_file_size",
    "voxel_view_budget", "voxel_view_empty", "voxel_view_metadata", "voxel_view_color", "voxel_view_alpha", "voxel_view_clipped",
    "invalid_voxel_models", "invalid_voxel_views", "missing_voxel_metadata", "unexpected_voxel_models", "voxel_target_unsupported",
    "missing_animation", "unexpected_animation", "incorrect_animation_frame_count", "incorrect_playback", "invalid_frame_time", "loop_seam_jump",
    "frame_outside_canvas", "invalid_frame_size", "invalid_raster_size", "invalid_editable_source", "missing_editable_source", "invalid_stored_delivery",
    "animation_requirement_mismatch", "incompatible_delivery", "aseprite_executable_missing", "aseprite_unavailable", "aseprite_timeout", "aseprite_process_exited",
    "aseprite_version_mismatch", "aseprite_operation_failed", "aseprite_probe_failed", "aseprite_temp_cleanup_failed",
    "aseprite_review_no_edits", "aseprite_review_invalid_patch", "aseprite_review_invalid_render", "aseprite_review_no_change"]),
  code: errors,
};

function sanitize(input: Attributes): Observation["attributes"] {
  const output: Observation["attributes"] = {};
  for (const [key, value] of Object.entries(input)) {
    if (numbers.has(key) && typeof value === "number" && Number.isFinite(value) && value >= 0) output[key] = Math.round(value);
    else if (flags.has(key) && typeof value === "boolean") output[key] = value;
    else if (typeof value === "string") {
      if (Object.hasOwn(enumFields, key) && enumFields[key]?.has(value)) output[key] = value;
      else if (key === "issuePath") output[key] = diagnosticPath(value.split("."));
      else if (key === "code") output[key] = "unknown";
      else if (key === "route" && /^\/api\/v1(?:\/[a-zA-Z0-9_:-]+)*$/.test(value) && value.length <= 128) output[key] = value;
      else if (["modelFingerprint", "sha256"].includes(key) && /^[0-9a-f]{64}$/.test(value)) output[key] = value;
      else if (key === "engine" && /^(?:pixelbolt|tilemap|openbone|image-provider|voxel)\/[0-9][0-9.]+(?:\+[a-z.-]+\d+)?$|^(?:agent-layout|image-provider)\/\d+$|^aseprite\/pebbly-[\d.]+\+agent-art\.\d+$/.test(value)) output[key] = value;
      else if (["revisionId", "parentRevisionId", "fileId", "assetId", "exportId", "batchId"].includes(key) && /^[a-z]{2,4}_[A-Za-z0-9]{1,64}$/.test(value)) output[key] = value;
    }
  }
  return output;
}

export function newTraceId() { return randomBytes(16).toString("hex"); }
export function elapsedMs(start: number) { return Math.max(0, Math.round(performance.now() - start)); }
export function errorCode(error: unknown) { return error instanceof DomainFailure ? error.code : "internal"; }

type Row = {
  id: number; occurred_at: string; level: Level; name: string; source: Source; trace_id: string; request_id: string | null;
  project_id: string | null; plan_id: string | null; job_id: string | null; attempt_id: string | null;
  worker_id: string | null; slot_id: string | null; duration_ms: number | null; attributes_json: string;
};

type ProcessLog = {
  directory: string;
  service: "api" | "worker";
  dailyFile?: { date: string; path: string };
};
type LogSink = "file" | "sqlite";

function localDate(now: Date): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return [now.getFullYear(), month, day].join("-");
}

export class Telemetry {
  private insertedEvents = 0;
  get localEventWrites() { return this.insertedEvents; }
  private processLog?: ProcessLog;
  private lastMaintenance = -Infinity;
  private sinkFailureAt: Partial<Record<LogSink, number>> = {};

  constructor(private readonly db: Db, private readonly clock: Clock,
    readonly retention = { days: 14, maxEvents: 50_000 }) {}

  enableProcessLogging(directory: string, service: ProcessLog["service"]) {
    this.processLog = { directory, service };
  }

  private unavailable(sink: LogSink) {
    const time = Date.now();
    if (this.processLog && time - (this.sinkFailureAt[sink] ?? -Infinity) >= 60_000) {
      this.sinkFailureAt[sink] = time;
      try {
        console.error(JSON.stringify({ version: 1, occurredAt: iso(this.clock.now()), source: "system",
          level: "error", name: "ops.sink_unavailable", attributes: { sink } }));
      } catch {}
    }
  }

  write(source: Source, name: EventName, fields: EventFields, attrs: Attributes = {}, level: Level = "info", durationMs?: number) {
    if (!allowedNames.has(name)) return;
    const now = this.clock.now();
    const event: Observation = { ...fields, version: 1, occurredAt: iso(now),
      source, name, level, durationMs, attributes: sanitize({ ...attrs, ...(fields.batchId && { batchId: fields.batchId }) }) };
    if (this.processLog) this.writeProcessLog(this.processLog, JSON.stringify(event), now);
    try {
      const result = this.db.run(`INSERT INTO observability_events
        (occurred_at, level, name, source, trace_id, request_id, project_id, plan_id, job_id, attempt_id, worker_id, slot_id, duration_ms, attributes_json)
        VALUES (:at, :level, :name, :source, :trace, :request, :project, :plan, :job, :attempt, :worker, :slot, :duration, :attributes)`, {
        at: event.occurredAt, level, name, source, trace: event.traceId, request: event.requestId ?? null,
        project: event.projectId ?? null, plan: event.planId ?? null, job: event.jobId ?? null, attempt: event.attemptId ?? null,
        worker: event.workerId ?? null, slot: event.slotId ?? null, duration: durationMs ?? null, attributes: JSON.stringify(event.attributes),
      });
      this.insertedEvents += result.changes;
    } catch { this.unavailable("sqlite"); }
  }

  private writeProcessLog(log: ProcessLog, line: string, now: Date) {
    try { console.log(line); } catch {}
    try {
      const date = localDate(now);
      if (log.dailyFile?.date !== date) {
        const directory = path.join(log.directory, date);
        mkdirSync(directory, { recursive: true, mode: 0o750 });
        log.dailyFile = { date, path: path.join(directory, log.service + ".jsonl") };
      }
      appendFileSync(log.dailyFile.path, line + "\n", { mode: 0o640 });
    } catch {
      log.dailyFile = undefined;
      this.unavailable("file");
    }
  }

  maintain(force = false) {
    const now = this.clock.now().getTime();
    if (!force && now - this.lastMaintenance < 60_000) return 0;
    this.lastMaintenance = now;
    try {
      const cutoff = iso(new Date(now - this.retention.days * 86_400_000));
      const removed = this.db.run(`DELETE FROM observability_events WHERE id IN (
        SELECT id FROM observability_events
        WHERE occurred_at < :cutoff OR id < COALESCE(
          (SELECT id FROM observability_events ORDER BY id DESC LIMIT 1 OFFSET :keep), 0
        )
        ORDER BY id LIMIT 1000
      )`, { cutoff, keep: this.retention.maxEvents - 1 }).changes;
      if (removed === 1000) this.lastMaintenance = -Infinity;
      return removed;
    } catch { this.unavailable("sqlite"); return 0; }
  }

  list(filter: LogFilter, projectId?: string): ObservationPage {
    const params: Params = { limit: filter.limit + 1 };
    const conditions: string[] = [];
    if (projectId) { conditions.push("project_id = :project"); params.project = projectId; }
    if (filter.traceId) { conditions.push("trace_id = :trace"); params.trace = filter.traceId; }
    if (filter.requestId) { conditions.push("request_id = :request"); params.request = filter.requestId; }
    if (filter.jobId) { conditions.push("job_id = :job"); params.job = filter.jobId; }
    if (filter.level) { conditions.push("level = :level"); params.level = filter.level; }
    if (filter.source) { conditions.push("source = :source"); params.source = filter.source; }
    if (filter.before) { conditions.push("id < :before"); params.before = filter.before; }
    const where = conditions.length ? "WHERE " + conditions.join(" AND ") : "";
    const rows = this.db.all<Row>(`SELECT * FROM observability_events ${where} ORDER BY id DESC LIMIT :limit`, params);
    const entries = rows.slice(0, filter.limit).map(row => ({
      id: row.id, version: 1 as const, occurredAt: row.occurred_at, level: row.level, name: row.name, source: row.source, traceId: row.trace_id,
      requestId: row.request_id ?? undefined, projectId: row.project_id ?? undefined, planId: row.plan_id ?? undefined,
      jobId: row.job_id ?? undefined, attemptId: row.attempt_id ?? undefined, workerId: row.worker_id ?? undefined,
      slotId: row.slot_id ?? undefined, durationMs: row.duration_ms ?? undefined,
      attributes: JSON.parse(row.attributes_json) as Observation["attributes"],
    }));
    return { entries, nextBefore: rows.length > filter.limit ? entries.at(-1)!.id : null };
  }

  diagnostics(): Diagnostics {
    const now = this.clock.now().getTime();
    const windowMinutes = 60;
    const cutoff = iso(new Date(now - windowMinutes * 60_000));
    const durations = (name: EventName, secondary: EventName = name): TimingSummary => {
      const values = this.db.all<{ ms: number }>(`SELECT duration_ms AS ms FROM observability_events
        WHERE name IN (:name, :secondary) AND occurred_at >= :cutoff AND duration_ms IS NOT NULL ORDER BY id DESC LIMIT 2000`, { name, secondary, cutoff })
        .map(row => row.ms).sort((a, b) => a - b);
      const count = values.length;
      return { count, p95Ms: count ? values[Math.ceil(count * .95) - 1]! : null,
        averageMs: count ? Math.round(values.reduce((sum, value) => sum + value, 0) / count) : null };
    };
    const rows = this.db.all<{ state: string; total: number; oldest: string | null }>(`SELECT state, count(*) AS total,
      MIN(CASE WHEN next_run_at <= :now THEN next_run_at END) AS oldest
      FROM jobs WHERE state IN ('queued', 'running', 'needs_attention') GROUP BY state`, { now: iso(new Date(now)) });
    const queued = rows.find(row => row.state === "queued");
    const queue = { queued: queued?.total ?? 0, running: rows.find(row => row.state === "running")?.total ?? 0,
      attention: rows.find(row => row.state === "needs_attention")?.total ?? 0,
      oldestWaitMs: queued?.oldest ? Math.max(0, now - Date.parse(queued.oldest)) : 0 };
    const active = this.db.get<{ total: number }>("SELECT count(*) AS total FROM worker_heartbeats WHERE last_seen_at >= :cutoff",
      { cutoff: iso(new Date(now - 15_000)) })?.total ?? 0;
    const recentErrors = this.db.get<{ total: number }>("SELECT count(*) AS total FROM observability_events WHERE level = 'error' AND occurred_at >= :cutoff", { cutoff })?.total ?? 0;
    const signals: Diagnostics["signals"] = [];
    if (!active) signals.push("worker_unavailable");
    if (queue.oldestWaitMs >= 30_000) signals.push("queue_waiting");
    if (recentErrors >= 3) signals.push("recent_failures");
    if (queue.attention > 0) signals.push("jobs_need_attention");
    return { windowMinutes, queue, worker: { active, online: active > 0 }, retention: this.retention, signals,
      recent: { errors: recentErrors, api: durations("api.request"), model: durations("model.session", "model.request"), jobs: durations("job.finished") } };
  }
}

type Scope = { telemetry: Telemetry; source: Source; fields: EventFields };
const storage = new AsyncLocalStorage<Scope>();
export const currentObservation = () => storage.getStore();

export function runObserved<T>(telemetry: Telemetry, source: Source, fields: Partial<EventFields>, fn: () => T): T {
  return storage.run({ telemetry, source, fields: { ...fields, traceId: fields.traceId && tracePattern.test(fields.traceId) ? fields.traceId : newTraceId() } }, fn);
}

export function addObservationFields(fields: Partial<EventFields>) {
  const scope = currentObservation();
  if (scope) Object.assign(scope.fields, fields);
}

export function withObservationFields<T>(fields: Partial<EventFields>, fn: () => T): T {
  const scope = currentObservation();
  return scope ? storage.run({ ...scope, fields: { ...scope.fields, ...fields } }, fn) : fn();
}

export function observe(name: EventName, attrs?: Attributes, opts: {
  level?: Level; source?: Source; durationMs?: number; fields?: Partial<EventFields>;
} = {}) {
  const scope = currentObservation();
  if (scope) scope.telemetry.write(opts.source ?? scope.source, name, { ...scope.fields, ...opts.fields }, attrs, opts.level, opts.durationMs);
}

export async function measure<T>(name: EventName, operation: () => Promise<T> | T,
    source?: Source, attributes?: Attributes): Promise<T> {
  const start = performance.now();
  try {
    const result = await operation();
    observe(name, { ...attributes, outcome: "ok" }, { source, durationMs: elapsedMs(start) });
    return result;
  } catch (error) {
    const diagnostic = error instanceof DomainFailure ? error.details : undefined;
    const aborted = error instanceof Error && (error.name === "AbortError" || error.name === "StaleAttemptError");
    observe(name, { ...attributes, outcome: aborted ? "aborted" : "failed", code: errorCode(error), providerStatus: diagnostic?.providerStatus,
      failureKind: diagnostic?.failureKind, submissionAttempts: diagnostic?.submissionAttempts },
      { level: aborted ? "warn" : "error", source, durationMs: elapsedMs(start) });
    throw error;
  }
}

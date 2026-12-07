import { tx } from "@/i18n/locales";
import { mkdir, readdir, rm } from "node:fs/promises";
import path from "node:path";
import type { ErrorCode, JobKind } from "@/contracts";
import { DomainFailure, toDomainError } from "../errors";
import { exportHandler } from "../export/exports";
import { scheduleWorkspaceBatches } from "../generation/execution/workspace-batches";
import { handleGenerationJob } from "../generation/execution/generation-job-handler";
import { runRigBake } from "../rig-import/service";
import { elapsedMs, errorCode, newTraceId, observe, runObserved } from "../observability";
import { iso, parseJson, sleep } from "../util";
import { type HandlerContext, type JobHandler, makeCheckpoint, type WorkerDeps } from "./context";
import { CancelRequestedError, type Claimed, StaleAttemptError } from "./queue";

export const DEFAULT_HANDLERS: Partial<Record<JobKind, JobHandler>> = {
  generation: handleGenerationJob,
  export: exportHandler,
  ingest: runRigBake,
};

/** Falhas que valem nova tentativa automática (antes da aceitação remota ou locais idempotentes). */
const RETRYABLE: ErrorCode[] = ["provider_unavailable", "storage_failed", "internal"];

export interface RunnerOptions {
  workerId: string;
  heartbeatMs: number;
  handlers?: Partial<Record<JobKind, JobHandler>>;
}

export class JobRunner {
  private registered = false;
  private readonly activeJobs = new Set<string>();
  private readonly handlers: Partial<Record<JobKind, JobHandler>>;

  constructor(
    private readonly deps: WorkerDeps,
    private readonly options: RunnerOptions,
  ) {
    this.handlers = options.handlers ?? DEFAULT_HANDLERS;
  }

  /** Reserva e executa um job. `false` quando a fila está vazia. */
  async runOnce(auxiliaryOnly = false): Promise<boolean> {
    const { queue, telemetry } = this.deps;
    if (this.registered && !this.matchesWorkspaceLimit()) return false;
    if (!auxiliaryOnly) scheduleWorkspaceBatches(this.deps);
    const claimed = queue.claim(this.options.workerId, auxiliaryOnly);
    if (!claimed) return false;
    const { job, attempt } = claimed;
    const { planId, batchId } = parseJson<{ planId?: string; batchId?: string }>(job.request_json) ?? {};
    return runObserved(telemetry, "worker", {
      projectId: job.project_id, planId, batchId, jobId: job.id, attemptId: attempt.id, traceId: job.trace_id ?? undefined,
      workerId: this.options.workerId,
    }, () => this.execute(claimed));
  }

  private async execute({ job, attempt }: Claimed): Promise<true> {
    const { queue } = this.deps;
    const started = performance.now();
    const queueMs = Math.max(0, this.deps.clock.now().getTime() - Date.parse(job.next_run_at));
    const controller = new AbortController();
    const workDir = path.join(this.deps.config.paths.staging, job.id, attempt.id);
    this.activeJobs.add(job.id);
    this.reportCurrentJobs();

    const timer = setInterval(() => {
      try {
        if (!queue.heartbeat(attempt)) controller.abort(new StaleAttemptError(attempt.id));
        else if (queue.isCancelRequested(job.id)) controller.abort(new CancelRequestedError(job.id));
      } catch (err) {
        observe("job.status_write_failed", { code: errorCode(err), reason: "heartbeat" }, { level: "error" });
      }
    }, this.options.heartbeatMs);

    const ctx: HandlerContext = {
      ...this.deps,
      job,
      attempt,
      signal: controller.signal,
      workDir,
      checkpoint: makeCheckpoint(queue, attempt, controller.signal),
    };

    observe("job.started", { kind: job.kind, attempt: attempt.number, queueMs, stage: job.stage });
    try {
      const handler = this.handlers[job.kind];
      if (!handler) throw new DomainFailure("capability_missing", tx(`Nenhum executor para jobs do tipo ${job.kind}`, `No executor for jobs of kind ${job.kind}`));
      await mkdir(workDir, { recursive: true });
      await handler(ctx);
      const after = queue.get(job.id);
      if (after?.state === "running" && after.current_attempt_id === attempt.id) {
        throw new DomainFailure("internal", tx("O executor terminou sem concluir o job", "The executor finished without completing the job"));
      }
    } catch (err) {
      this.handleError(ctx, err);
    } finally {
      clearInterval(timer);
      controller.abort(new StaleAttemptError(attempt.id));
      this.activeJobs.delete(job.id);
      this.reportCurrentJobs();
      await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    }
    const final = queue.get(job.id);
    const state = final?.current_attempt_id === attempt.id ? final.state : undefined;
    observe("job.finished", { kind: job.kind, state, stage: final?.stage, attempt: attempt.number, executionDurationMs: final?.execution_duration_ms,
      outcome: !state ? "unknown" : state === "succeeded" ? "ok" : state === "cancelled" ? "cancelled" : state === "needs_attention" ? "needs_attention" : "failed" },
    { durationMs: elapsedMs(started), level: state === "needs_attention" || !state ? "warn" : "info" });
    return true;
  }

  private handleError(ctx: HandlerContext, err: unknown) {
    const { queue } = this.deps;
    try {
      if (err instanceof StaleAttemptError || (ctx.signal.aborted && ctx.signal.reason instanceof StaleAttemptError)) {
        // Outro worker assumiu ou o job foi encerrado: nada a publicar.
        observe("job.lease_lost", { reason: "stale_attempt", attempt: ctx.attempt.number }, { level: "warn" });
        return;
      }
      if (err instanceof CancelRequestedError || ctx.signal.reason instanceof CancelRequestedError) {
        queue.acknowledgeCancel(ctx.attempt, err instanceof CancelRequestedError ? err.note : undefined);
        observe("job.cancelled", { outcome: "cancelled" });
        return;
      }
      const failure = toDomainError(err);
      const retryAfterMs = typeof failure.details?.retryAfterMs === "number" ? failure.details.retryAfterMs : undefined;
      const state = queue.fail(ctx.attempt, failure, { retryable: RETRYABLE.includes(failure.code), ...(retryAfterMs ? { retryAfterMs } : {}) });
      observe("job.failed", { code: failure.code, state, requeued: state === "queued" }, { level: "error" });
    } catch (inner) {
      if (inner instanceof StaleAttemptError) {
        observe("job.lease_lost", { reason: "stale_attempt" }, { level: "warn" });
        return;
      }
      observe("job.status_write_failed", { code: errorCode(inner) }, { level: "error" });
    }
  }

  private reportCurrentJobs() {
    const jobId = this.activeJobs.values().next().value ?? null;
    this.deps.db.run("UPDATE worker_heartbeats SET current_job_id = :job WHERE worker_id = :w", { job: jobId, w: this.options.workerId });
  }

  private matchesWorkspaceLimit() {
    return this.deps.db.get<{concurrency: number}>("SELECT concurrency FROM generation_runtime WHERE id=1")?.concurrency === this.deps.config.generationConcurrency;
  }

  registerHeartbeat(pid: number) {
    const now = iso(this.deps.clock.now());
    this.deps.db.transaction(() => {
      const limit = this.deps.config.generationConcurrency;
      const mismatch = this.deps.db.get(`SELECT 1 FROM worker_heartbeats WHERE worker_id<>:id
        AND (last_seen_at>:cutoff OR EXISTS (SELECT 1 FROM job_attempts a JOIN jobs j ON j.current_attempt_id=a.id
          WHERE a.worker_id=worker_heartbeats.worker_id AND a.finished_at IS NULL AND a.lease_expires_at>:now))
        AND generation_concurrency IS NOT :limit`,
      { id: this.options.workerId, cutoff: iso(new Date(Date.parse(now) - 15_000)), now, limit });
      if (mismatch) throw new Error("Incompatible production worker. Drain old workers and use the same PIXELFORGE_GENERATION_CONCURRENCY.");
      this.deps.db.run("INSERT INTO generation_runtime VALUES (1,:limit) ON CONFLICT(id) DO UPDATE SET concurrency=excluded.concurrency", { limit });
      this.deps.db.run(`INSERT INTO worker_heartbeats (worker_id,pid,started_at,last_seen_at,generation_concurrency)
        VALUES (:w,:pid,:now,:now,:limit) ON CONFLICT(worker_id) DO UPDATE SET
        pid=excluded.pid,last_seen_at=excluded.last_seen_at,generation_concurrency=excluded.generation_concurrency`,
      { w: this.options.workerId, pid, now, limit });
    });
    this.registered = true;
  }

  beat() {
    if (this.registered && !this.matchesWorkspaceLimit()) throw new Error("Worker concurrency configuration has changed. Restart this worker.");
    this.deps.db.run("UPDATE worker_heartbeats SET last_seen_at = :now WHERE worker_id = :w", {
      now: iso(this.deps.clock.now()),
      w: this.options.workerId,
    });
  }

  /** Laço principal: espera curta quando a fila está vazia. */
  async loop(stop: AbortSignal, idleMs = 500): Promise<void> {
    // One additional channel remains available to exports, review and import jobs.
    await Promise.all(Array.from({ length: this.deps.config.generationConcurrency + 1 }, (_, index) =>
      this.consume(stop, idleMs, index === this.deps.config.generationConcurrency)));
  }

  private async consume(stop: AbortSignal, idleMs: number, auxiliaryOnly: boolean) {
    while (!stop.aborted) {
      let worked = false;
      try {
        worked = await this.runOnce(auxiliaryOnly);
      } catch (err) {
        this.deps.telemetry.write("worker", "worker.loop_failed", { traceId: newTraceId(), workerId: this.options.workerId },
          { code: errorCode(err), reason: "loop" }, "error");
      }
      if (!worked) await sleep(idleMs, stop).catch(() => undefined);
    }
  }
}

/**
 * Reconciliação na inicialização (02 §persistência, item 3): remove pastas de
 * staging de tentativas encerradas. Reservas vencidas são reassumidas pela
 * própria fila no próximo `claim`.
 */
export async function reconcileStaging(deps: WorkerDeps): Promise<number> {
  const root = deps.config.paths.staging;
  let removed = 0;
  const jobs = await readdir(root, { withFileTypes: true }).catch(() => []);
  for (const jobDir of jobs) {
    if (!jobDir.isDirectory() || jobDir.name === "tmp") continue;
    const attempts = await readdir(path.join(root, jobDir.name), { withFileTypes: true }).catch(() => []);
    for (const attemptDir of attempts) {
      const live = deps.db.get<{ id: string }>(
        `SELECT a.id FROM job_attempts a JOIN jobs j ON j.current_attempt_id = a.id
         WHERE a.id = :id AND a.finished_at IS NULL AND j.state = 'running'`,
        { id: attemptDir.name },
      );
      if (!live) {
        await rm(path.join(root, jobDir.name, attemptDir.name), { recursive: true, force: true });
        removed++;
      }
    }
    await rm(path.join(root, jobDir.name)).catch(() => undefined);
  }
  return removed;
}

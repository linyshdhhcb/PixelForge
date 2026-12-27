import { getCachedOutput, getSharedRecipe, precedingSlotOutput, productionKeys, restoreVoxelCheckpoint } from "../production-cache";
import { deliveryMismatch, registeredDelivery, verifyDeliveryFiles } from "../delivery-integrity";
import { tryAcpLease } from "@/agent/acp-gate";
import type { PlanIR, PlanSlot, SlotOutput } from "@/contracts/asset-plan";
import { DomainFailure, toDomainError } from "../../errors";
import type { HandlerContext } from "../../jobs/context";
import { CancelRequestedError, StaleAttemptError } from "../../jobs/queue";
import { observe } from "../../observability";
import type { Execution } from "../../runtime-settings";
import { iso, parseJson } from "../../util";
import { addRunEvent, type AssetRunRequest, type SlotCheckpoint } from "../planning/asset-harness";
import { acquireProductionSlot, releaseProductionSlot, reportBatchProgress } from "./production-permits";
import { dependencyResolver, type BoundInput } from "./production-dependencies";

export async function runProductionSlots(ctx: HandlerContext, input: AssetRunRequest, plan: PlanIR, execution: Execution | undefined,
  scope: string, slots: PlanSlot[], previousPlanId: string | null,
  produce: (slot: PlanSlot, dependencies: BoundInput[], signal: AbortSignal, previous: SlotOutput | null) => Promise<SlotOutput | null>) {
  const projectId = ctx.job.project_id;
  const parts = new Map(ctx.queue.ensureParts(ctx.attempt, input.slots.map(partKey => ({ partKey }))).map(part => [part.part_key, part]));
  const output = new Map<string, SlotOutput>();
  const resolve = dependencyResolver(ctx, input, plan.slots);
  const pending = new Map(slots.map(slot => [slot.id, slot]));
  const active = new Map<string, Promise<void>>();
  const baselines = new Map<string, SlotOutput | null>();
  const failures: DomainFailure[] = [];
  let wake = Promise.withResolvers<void>();
  let interrupt: unknown;
  let retryAt: string | undefined;
  const now = () => iso(ctx.clock.now());

  function failSlot(slot: PlanSlot, error: unknown) {
    if (error instanceof CancelRequestedError || error instanceof StaleAttemptError) throw error;
    ctx.checkpoint();
    const failure = toDomainError(error);
    const uncertain = failure.code === "submission_uncertain";
    const blocked = failure.code === "coverage_incomplete";
    ctx.queue.fenced(ctx.attempt, () => {
      ctx.queue.updatePart(ctx.attempt, slot.id, {
        execution_state: uncertain ? "uncertain" : blocked ? "blocked" : "failed",
        ...(uncertain && { remote_state: "uncertain" }), error_json: JSON.stringify(failure.toJSON()),
        wait_for: blocked && typeof failure.details?.slotId === "string" ? failure.details.slotId : null
      });
      const kind = uncertain ? "slot.needs_attention" : "slot.failed";
      addRunEvent(ctx.db, ctx.job.id, now(), kind, slot.id, { code: failure.code });
      observe(kind, { code: failure.code, reason: failure.details?.reason }, { level: uncertain ? "warn" : "error", fields: { slotId: slot.id } });
    });
    failures.push(failure);
  }
  function wait(slot: PlanSlot, state: string, reason: string | null, until?: string) {
    const part = parts.get(slot.id)!;
    if (until && (!retryAt || until < retryAt)) retryAt = until;
    if (part.execution_state === state && part.wait_for === reason && part.retry_at === (until ?? null)) return;
    parts.set(slot.id, ctx.queue.updatePart(ctx.attempt, slot.id, { execution_state: state, wait_for: reason, retry_at: until ?? null }));
    observe("slot.waiting", { reason: state === "waiting" ? "dependency" : state === "backoff" ? "rate_limit" : "capacity" }, { fields: { slotId: slot.id } });
  }

  try {
    while (pending.size || active.size) {
      if (interrupt) throw interrupt;
      ctx.checkpoint();
      wake = Promise.withResolvers<void>();
      let progress = false;
      retryAt = undefined;
      const throttle = ctx.db.get<{ retry_at: string }>("SELECT retry_at FROM generation_backoff WHERE scope=:scope AND retry_at>:now", { scope, now: now() });
      for (const [id, slot] of pending) {
        if (active.size >= ctx.config.generationConcurrency) break;
        const part = parts.get(id)!;
        const saved = parseJson<SlotCheckpoint>(part.processed_json);
        if (saved?.output) {
          // A checkpoint is an immutable reference, not proof that its delivery
          // is still approved, registered and readable after downtime.
          const artifact = saved.output;
          const issue = deliveryMismatch(slot, artifact);
          if (issue || !registeredDelivery(ctx.db, projectId, artifact, slot) || !await verifyDeliveryFiles(ctx.blobs, artifact)) {
            if (slot.spec.production === "voxel-static") {
              try {
                const checkpoint = restoreVoxelCheckpoint(ctx.db, projectId, slot, artifact);
                // Keep the original submission count. The rebuilt delivery will be charged to the byte ledger exactly once.
                parts.set(id, ctx.queue.updatePart(ctx.attempt, id, { processed_json: JSON.stringify(checkpoint),
                  accounted_bytes: null, execution_state: "ready", error_json: null, wait_for: null }));
              } catch (error) {
                failSlot(slot, error);
                pending.delete(id);
              }
              progress = true;
              continue;
            }
            failSlot(slot, new DomainFailure("coverage_incomplete", "The saved delivery must be restored before resuming.",
              { reason: issue ?? "invalid_stored_delivery" }));
          } else {
            if (part.error_json) ctx.queue.updatePart(ctx.attempt, id, { execution_state: "published", error_json: null, wait_for: null });
            output.set(id, artifact);
          }
          pending.delete(id); progress = true; continue;
        }
        if (["blocked", "failed", "uncertain"].includes(part.execution_state ?? "") && part.error_json) {
          const stored = JSON.parse(part.error_json);
          failures.push(new DomainFailure(stored.code, stored.message, stored.details));
          pending.delete(id); progress = true; continue;
        }
        if (part.retry_at && part.retry_at > now() && part.execution_state === "backoff") {
          wait(slot, "backoff", null, part.retry_at);
          continue;
        }
        try {
          const { inputs, waiting } = resolve(slot);
          if (waiting) { wait(slot, "waiting", waiting); continue; }
          if (!baselines.has(id)) baselines.set(id, precedingSlotOutput(ctx.db, projectId, previousPlanId, id));
          const previous = baselines.get(id) ?? null;
          const { recipeKey: key, cacheKey } = productionKeys(slot, plan, input, inputs.map(item => item.revisionId), previous);
          const needsModel = slot.engine?.modelRuns && !saved?.recipe &&
            !getSharedRecipe(ctx.db, projectId, key) && !getCachedOutput(ctx.db, projectId, cacheKey);
          if (throttle && needsModel) {
            wait(slot, "backoff", null, throttle.retry_at); continue;
          }
          const needsLocal = execution?.agent.mode === "local" && execution.production !== "image" && needsModel;
          const lease = needsLocal && execution.agent.mode === "local" ? tryAcpLease(ctx.db, execution.agent.command, ctx.config.generationConcurrency) : null;
          if (needsLocal && !lease) { wait(slot, "ready", null); continue; }
          let acquired = false;
          try { acquired = acquireProductionSlot(ctx, id, key ? [cacheKey, key] : [cacheKey]); }
          finally { if (!acquired) lease?.release(); }
          if (!acquired) { wait(slot, "ready", null); continue; }
          const work = lease ? lease.run(() => produce(slot, inputs, AbortSignal.any([ctx.signal, lease.signal]), previous))
            : produce(slot, inputs, ctx.signal, previous);
          const task = work.then(result => {
            if (result) output.set(id, result);
            else {
              const updated = ctx.queue.parts(ctx.job.id).find(p => p.part_key === id)!;
              parts.set(id, updated); pending.set(id, slot);
            }
          }).catch(error => failSlot(slot, error)).finally(() => {
            try { releaseProductionSlot(ctx, id); } finally { lease?.release(); }
          }).catch(error => { interrupt = error; }).finally(() => {
            active.delete(id);
            wake.resolve();
          });
          active.set(id, task);
        } catch (error) { failSlot(slot, error); }
        pending.delete(id); progress = true;
      }
      if (active.size) {
        // Other processes can release an input or a permit while a long-running sibling is still busy.
        const poll = pending.size && active.size < ctx.config.generationConcurrency ? setTimeout(wake.resolve, 500) : undefined;
        try { await wake.promise; } finally { clearTimeout(poll); }
      } else if (!progress && pending.size) {
        const waitingOnlyOnSelf = [...pending.keys()].every(id => {
          const part = parts.get(id)!;
          return part.execution_state === "waiting" && part.wait_for && pending.has(part.wait_for);
        });
        if (waitingOnlyOnSelf) throw new DomainFailure("coverage_incomplete", "Cyclic production dependencies.", { slotId: pending.keys().next().value });
        const hasOtherWait = [...pending.keys()].some(id => parts.get(id)?.execution_state !== "backoff");
        ctx.queue.fenced(ctx.attempt, () => reportBatchProgress(ctx));
        ctx.queue.deferProduction(ctx.attempt, !hasOtherWait && retryAt ? retryAt : iso(new Date(ctx.clock.now().getTime() + 15_000)));
        return;
      }
    }
  } finally {
    await Promise.allSettled(active.values());
  }
  if (interrupt) throw interrupt;
  ctx.checkpoint();
  const uncertain = failures.find(error => error.code === "submission_uncertain");
  if (uncertain) { ctx.queue.needsAttention(ctx.attempt, uncertain); return; }
  if (failures.length) throw failures.find(error => error.code !== "coverage_incomplete") ?? failures[0];
  return output;
}

import { DomainFailure } from "../../errors";
import { upstreamReady } from "../../generation/execution/workspace-batches";
import { observe } from "../../observability";
import type { HandlerContext } from "../../jobs/context";
import { invariant } from "./graph";
import type { Change } from "./store";

export async function remote(ctx: HandlerContext, key: string, limit: number, make: () => Promise<unknown>) {
  const { queue, attempt, job } = ctx;
  const parts = queue.parts(job.id),
    part = parts.find((t) => t.part_key === key)!;
  if (part.processed_json) return JSON.parse(part.processed_json);
  const attention = () => new DomainFailure("submission_uncertain", "Check the provider receipt before retrying.");
  if (["uncertain", "sending"].includes(part.remote_state)) {
    queue.needsAttention(attempt, attention());
    throw attention();
  }
  if (parts.reduce((n, p) => n + p.submit_count, 0) >= limit)
    throw new DomainFailure("budget_exceeded", "Revision set retry budget exhausted.");
  ctx.checkpoint();
  queue.setStage(attempt, "submit");
  queue.updatePart(attempt, key, { remote_state: "sending" }, { countSubmission: true });
  try {
    const result = await make();
    queue.updatePart(attempt, key, { processed_json: JSON.stringify(result), remote_state: "completed" });
    return result;
  } catch (e) {
    if (ctx.signal.aborted) throw e;
    if (
      e instanceof DomainFailure &&
      ["budget_exceeded", "provider_auth", "provider_rejected", "validation_failed", "capability_missing"].includes(
        e.code,
      )
    ) {
      queue.updatePart(attempt, key, { remote_state: "rejected" });
      throw e;
    }
    queue.updatePart(attempt, key, { remote_state: "uncertain" });
    queue.needsAttention(attempt, attention());
    throw attention();
  }
}
export async function dispatch(
  plan: Change[],
  available: Map<string, string>,
  limit: number,
  run: (item: Change) => Promise<string>,
) {
  const pending = new Set(plan.filter((c) => !available.has(c.id))),
    failures: unknown[] = [];
  while (pending.size) {
    const runnable = [...pending].filter((c) => upstreamReady(c.dependencies, id=>available.has(id)));
    const ready = runnable.filter(c=>c.batch===runnable[0]?.batch);
    if (!ready.length) break;
    for (let i = 0; i < ready.length; i += limit) {
      const group = ready.slice(i, i + limit);
      const settled = await Promise.allSettled(
        group.map(async (c) => {
          pending.delete(c);
          available.set(c.id, await run(c));
        }),
      );
      for (const s of settled) if (s.status === "rejected") failures.push(s.reason);
    }
  }
  if (failures.length) throw failures[0];
  invariant(!pending.size, "unresolved_upstream");
}
export function checkpoint(ctx: HandlerContext, key: string) {
  const part = ctx.queue.parts(ctx.job.id).find((p) => p.part_key === key);
  if (part?.processed_json) {
    observe("set.reused", { slotId: key, reason: "verified_checkpoint" });
    return JSON.parse(part.processed_json).output as string;
  }
}

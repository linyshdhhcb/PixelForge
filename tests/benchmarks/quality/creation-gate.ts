import { z } from "zod";
import { canonicalDigest } from "@/domain/canonical-json";
import { verifyCreationSeal, type CreationSeal } from "./creation-seal";
import { limitsSchema, type Order, type ScheduleEntry } from "./creation-verdict";
import { open, openDigest, reserved } from "./suite";

const experimentSchema = z.enum(["feedback", "model"]);
const permissionSchema = z.strictObject({ mode: z.literal("synthetic-only"), digest: z.string().regex(/^[a-f0-9]{64}$/) });
const faultSchema = z.strictObject({
  call: z.int().positive().max(1600),
  issue: z.enum(["auth", "billing", "quota", "cancelled", "contamination", "version-drift",
    "unauthorized", "locked-change", "original-overwritten", "duplicate-charge", "wrong-revision",
    "refused", "timeout", "failed", "retry"]),
});
type Fault = z.infer<typeof faultSchema>;
type Stage = "plan" | "generate" | "review" | "repair" | "retry";
type Event = Pick<ScheduleEntry, "id" | "side"> & {
  scope: string; stage: Stage; result: Fault["issue"] | "ok"; ms: number;
};

// Two fixed fixture identities. There is no user-supplied endpoint, transport, or live mode.
export function freezeRehearsal(root: string, seal: CreationSeal, experiment: z.infer<typeof experimentSchema>,
  limits: z.input<typeof limitsSchema> = {}) {
  verifyCreationSeal(root, seal);
  const control = { model: "fixture-1@1", strategy: "current" };
  const arms = { A: control, B: experimentSchema.parse(experiment) === "model"
    ? { ...control, model: "fixture-2@1" } : { ...control, strategy: "feedback-once" } };
  const fixed = {
    protocol: "creation-rehearsal/1", acceptance: "quality-ux/B", source: "bcbb39a8d7ae5f83b1fcdaad94ff202693213c10",
    endpoint: "in-memory", tools: "fixture/1", capabilities: ["structured", "image"],
    temperature: 0, inputs: "synthetic-only", reference: "none", cache: "per-task", concurrency: 1,
    maxTasks: 80, ordering: "ABBA", grading: "random-blind", openDigest,
  };
  const config = { fixed, experiment, arms, limits: limitsSchema.parse(limits), seal: structuredClone(seal) };
  const cases = reserved.flatMap((_, i) => [
    ...open.slice(i * 3, i * 3 + 3).map(item => ({ id: item.id, digest: canonicalDigest(item) })),
    seal.items[i]!,
  ]);
  const schedule: ScheduleEntry[] = cases.flatMap((input, i) => {
    const lock = canonicalDigest({ input, seed: i, fixed, holdout: seal.digest, limits: config.limits });
    const sides = i % 2 ? ["B", "A"] as const : ["A", "B"] as const;
    return sides.map(side => ({ id: input.id, side, version: canonicalDigest(arms[side]), lock }));
  });
  return { ...config, schedule, digest: canonicalDigest({ config, schedule }) };
}
export type Rehearsal = ReturnType<typeof freezeRehearsal>;

// Exercise dispatch decisions using synthetic events only. An interrupted task has a trace,
// never a fabricated completed order. No resumption, provider calls or production writes.
export function rehearse(root: string, plan: Rehearsal, permission: unknown, faults: unknown = []) {
  const parsed = permissionSchema.safeParse(permission);
  if (!parsed.success || parsed.data.digest !== plan.digest) throw Error("Q02: missing simulation permission");
  const frozen = freezeRehearsal(root, plan.seal, plan.experiment, plan.limits);
  if (canonicalDigest(frozen) !== canonicalDigest(plan)) throw Error("Q02: plan changed");
  const input = z.array(faultSchema).max(1600).safeParse(faults);
  if (!input.success) throw Error("Q02: invalid fault");
  const injections = new Map(input.data.map(row => [row.call, row.issue]));
  if (injections.size !== input.data.length) throw Error("Q02: duplicate fault");
  const events: Event[] = [], orders: Order[] = [];
  const { limits } = frozen;
  const finish = (stop: Fault["issue"] | "total-limit" | "task-limit" | "time-limit" | null) => ({ stop, orders, events });

  for (const task of frozen.schedule) {
    const { id, side } = task;
    const scope = canonicalDigest({ plan: frozen.digest, id, side });
    const stages: Stage[] = ["plan", "generate"];
    if (frozen.arms[side].strategy === "feedback-once" && "SPATI".includes(id[0]!)) {
      stages.push("review");
      if (id === "I01") stages.push("repair");
    }
    let calls = 0, ms = 0;
    let result: Order["result"] = "delivered";
    while (stages.length) {
      if (events.length >= limits.totalCalls) return finish("total-limit");
      if (calls >= limits.perTask) return finish("task-limit");
      if (ms >= limits.timeoutMs) return finish("time-limit");
      const stage = stages.shift()!;
      const issue = injections.get(events.length + 1) ?? "ok";
      const duration = issue === "timeout" ? limits.timeoutMs - ms : Math.min(10, limits.timeoutMs - ms);
      events.push({ id, side, scope, stage, result: issue, ms: duration });
      calls++;
      ms += duration;
      if (issue === "retry") {
        // Only a pre-acceptance error may be retried, never a second review or repair.
        if (stage !== "plan" && stage !== "generate") return finish("retry");
        stages.unshift("retry");
      } else if (issue === "failed" || issue === "timeout" || issue === "refused") {
        // Feedback is optional. Preserve a validated first render when feedback itself fails.
        if (stage !== "review" && stage !== "repair") result = issue;
        break;
      } else if (issue !== "ok") return finish(issue);
    }
    const ok = result === "delivered";
    const revision = ok ? canonicalDigest({ scope, calls, stage: "first-final" }) : null;
    orders.push({ ...task, calls, ms, result, firstFinal: revision, delivered: revision,
      technical: ok, complete: ok, redLines: [], input: 10 * calls, output: 5 * calls, cached: 0, costMicros: null });
  }
  return finish(null);
}

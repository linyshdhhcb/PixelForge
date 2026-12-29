import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { creationFingerprint, sealCreation, type CreationSeal } from "./creation-seal";
import { reserved } from "./suite";
import { freezeRehearsal, rehearse, type Rehearsal } from "./creation-gate";
import { dryRun } from "./creation-dry-run";

let root: string, seal: CreationSeal, plan: Rehearsal;
const permit = () => ({ mode: "synthetic-only" as const, digest: plan.digest });
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pf-q02-test-"));
  seal = sealCreation(root, "test", reserved.map(id => ({ id, required: "test-" + id })), {
    revealed: reserved.map(id => creationFingerprint("previous-" + id)), showcase: [], tuning: [],
  });
  plan = freezeRehearsal(root, seal, "feedback");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test("refuse missing permission, wider scope, substituted inputs or extra fields", () => {
  expect(() => rehearse(root, plan, undefined)).toThrow("permission");
  expect(() => rehearse(root, plan, { ...permit(), mode: "real" })).toThrow("permission");
  expect(() => rehearse(root, plan, { ...permit(), endpoint: "local" })).toThrow("permission");
  expect(() => rehearse(root, plan, permit(), [{ call: 1, issue: "quota", body: "private" }])).toThrow("fault");
  const changed = structuredClone(plan);
  changed.schedule[1]!.lock = "f".repeat(64);
  expect(() => rehearse(root, changed, permit())).toThrow("changed");
  const other = freezeRehearsal(root, seal, "model");
  expect(() => rehearse(root, other, permit())).toThrow("permission");
});

test("freeze one variable per experiment and alternate order with isolated paired inputs", () => {
  expect(plan.schedule.map(row => row.side).join("")).toBe("ABBA".repeat(20));
  expect(plan.schedule[0]!.lock).toEqual(plan.schedule[1]!.lock);
  expect(new Set(plan.schedule.map(row => row.lock)).size).toBe(40);
  expect(new Set(plan.schedule.map(row => row.version)).size).toBe(2);
  expect(plan.arms.A.model).toBe(plan.arms.B.model);
  expect(plan.arms.A.strategy).not.toBe(plan.arms.B.strategy);
  plan = freezeRehearsal(root, seal, "model");
  expect(plan.arms.A.model).not.toBe(plan.arms.B.model);
  expect(plan.arms.A.strategy).toBe(plan.arms.B.strategy);
  const result = rehearse(root, plan, permit());
  expect(result.stop).toBeNull();
  expect(result.orders).toHaveLength(80);
  expect(result.events).toHaveLength(160);
  expect(new Set(result.events.map(event => event.scope)).size).toBe(80);
  expect(result.events.some(event => event.stage === "review")).toBeFalse();
});

test("stop before the next request on global, task and duration limits", () => {
  for (const [limits, reason, count] of [
    [{ totalCalls: 3 }, "total-limit", 3],
    [{ perTask: 1 }, "task-limit", 1],
    [{ timeoutMs: 10 }, "time-limit", 1],
  ] as const) {
    plan = freezeRehearsal(root, seal, "feedback", limits);
    const result = rehearse(root, plan, permit());
    expect(result.stop).toBe(reason);
    expect(result.events).toHaveLength(count);
    expect(result.orders.length).toBeLessThan(2);
  }
  expect(() => freezeRehearsal(root, seal, "feedback", { totalCalls: 1601 })).toThrow();
  expect(() => freezeRehearsal(root, seal, "feedback", { perTask: 21 })).toThrow();
});

test("stop at the failing request and retain counted calls without continuing a partial pair", () => {
  for (const issue of ["auth", "billing", "quota", "cancelled", "contamination", "version-drift",
    "duplicate-charge", "locked-change", "original-overwritten", "unauthorized", "wrong-revision"] as const) {
    const result = rehearse(root, plan, permit(), [{ call: 3, issue }]);
    expect(result.stop).toBe(issue);
    expect(result.events).toHaveLength(3);
    expect(result.orders).toHaveLength(1);
    expect(result.events.at(-1)!.result).toBe(issue);
  }
});

test("keep refused, timed out and failed orders in the denominator, account for retries and one repair", () => {
  const result = rehearse(root, plan, permit(), [
    { call: 1, issue: "refused" }, { call: 2, issue: "timeout" }, { call: 3, issue: "failed" },
    { call: 4, issue: "retry" },
  ]);
  expect(result.orders).toHaveLength(80);
  expect(result.orders.slice(0, 3).map(o => o.result)).toEqual(["refused", "timeout", "failed"]);
  expect(result.orders[3]!.calls).toBe(3);
  expect(result.events[4]!.stage).toBe("retry");
  expect(result.events.length).toBe(result.orders.reduce((n, row) => n + row.calls, 0));
  expect(result.orders.every(row => row.costMicros === null)).toBeTrue();
  expect(result.events.filter(row => row.stage === "repair")).toHaveLength(1);
  expect(result.events.filter(row => row.stage === "review").every(row => row.side === "B")).toBeTrue();
});

test("failed optional feedback keeps the first output, repeated feedback is stopped", () => {
  const timeout = rehearse(root, plan, permit(), [{ call: 5, issue: "timeout" }]);
  expect(timeout.events[4]!.stage).toBe("review");
  expect(timeout.orders[1]!.result).toBe("delivered");
  expect(timeout.orders[1]!.ms).toBe(plan.limits.timeoutMs);
  expect(timeout.orders[1]!.firstFinal).toBe(timeout.orders[1]!.delivered);
  expect(rehearse(root, plan, permit(), [{ call: 5, issue: "retry" }]).stop).toBe("retry");
});

test("a full synthetic rehearsal seals and scores 40 pairs without granting a release", async () => {
  const result = await dryRun();
  expect(result).toMatchObject({
    mode: "synthetic-only", realRequests: 0, realQuality: "untested", production: "unchanged",
    simulation: { pairs: 40, status: "blocked", recommendedEngines: [] },
  });
  expect(result.simulation.reasons).toContain("net-gain");
  expect(result.review.some(r => r.status === "applied" && r.attempts === 1)).toBeTrue();
  expect(JSON.stringify(result)).not.toMatch(/prompt|synthetic-S04|previous-|token"|[\\/](?:tmp|Users)[\\/]/i);
});

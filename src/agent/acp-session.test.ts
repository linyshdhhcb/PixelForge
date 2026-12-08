import { expect, test } from "bun:test";
import path from "node:path";
import { Db } from "@/server/db/connection";
import { makeTestStudio } from "@/server/testing";
import { tryAcpLease, withAcpSession } from "./acp-gate";
import { runAcp } from "./acp-session";

const agent = { name: "Local adapter", command: process.execPath, args: [] };

test("one local identity shares two fenced lanes across connections and nested planner calls", async () => {
  const studio = makeTestStudio();
  const second = new Db(studio.config.paths.database);
  const first = tryAcpLease(studio.db, agent, 2)!;
  const other = tryAcpLease(second, agent, 2)!;
  try {
    expect(first).toBeTruthy();
    expect(other).toBeTruthy();
    expect(tryAcpLease(second, agent, 2)).toBeNull();
    expect(await first.run(() => withAcpSession(studio.config.paths.dataDir, agent, AbortSignal.timeout(1000),
      async () => "already reserved"))).toBe("already reserved");
    first.release();
    const replacement = tryAcpLease(second, agent, 2)!;
    try {
      first.release();
      expect(tryAcpLease(studio.db, agent, 2)).toBeNull();
    } finally { replacement.release(); }
  } finally { other.release(); first.release(); second.close(); studio.cleanup(); }
});

async function runProgressFixture(mode: string, idleMs: number, maxMs: number) {
  let valid = false;
  await runAcp({ ...agent, args: ["--no-env-file", path.resolve("src/agent/fixtures/acp-progress.ts"), mode] }, {
    instruction: "Submit the token.", context: { token: "probe" },
    tool: { name: "submit_probe", description: "Submit token", inputSchema: { type: "object", properties: { token: { type: "string" } } } },
    submit(value) { valid = (value as { token?: string }).token === "probe"; return "OK"; },
    hasResult: () => valid,
  }, undefined, { idleMs, maxMs });
  return valid;
}

test("progress from the active ACP session extends the idle deadline until a validated result arrives", async () => {
  expect(await runProgressFixture("--progress-active", 1000, 8000)).toBe(true);
}, 10000);

test("updates for a different ACP session cannot keep a stalled turn alive", async () => {
  await expect(runProgressFixture("--progress-other-session", 1000, 8000)).rejects.toThrow("stopped reporting progress");
});

test("active ACP progress cannot extend the absolute deadline", async () => {
  await expect(runProgressFixture("--progress-active", 4000, 1100)).rejects.toThrow("maximum duration");
});

test("reports a local Agent's service quota with a sanitized error", async () => {
  await expect(runProgressFixture("--quota", 3000, 8000)).rejects.toMatchObject({
    code: "provider_balance", message: "The local Agent has reached its model usage limit.",
  });
});

test("a local Agent receives the rejection and can resubmit a corrected proposal", async () => {
  const rejection = "Return an animation instead of a static proposal.";
  const proposals: string[] = [];
  await runAcp({ ...agent, args: ["--no-env-file", path.resolve("src/agent/fixtures/acp-progress.ts"), "--retry-with-feedback"] }, {
    instruction: "Submit the proposal.", context: {},
    tool: { name: "submit_probe", description: "Submit proposal", inputSchema: { type: "object", properties: { token: { type: "string" } } } },
    submit(value) {
      const { token } = value as { token: string };
      proposals.push(token);
      return token === "clip" ? "OK" : rejection;
    },
    hasResult: () => proposals.at(-1) === "clip",
    validationFeedback: () => rejection,
  }, undefined, { idleMs: 3000, maxMs: 8000 });
  expect(proposals).toEqual(["still", "clip"]);
});

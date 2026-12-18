import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { cases, directory, units, save, sha, setDigest, counterpart, type Run, type Entry } from "./base";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { order, replay, report } from "./report";
import { enqueue, lockRun } from "./resume";
import { absolute, paired, type Ballot } from "./scoring";
import { gifDelays } from "./media";
import type { Bench } from "./live";

test("12 inputs, 20 observations and three blind holdouts", () => {
  expect(cases).toHaveLength(12);
  expect(units).toHaveLength(20);
  expect(units.filter((u) => u.item.playback === "still")).toHaveLength(8);
  expect(cases.filter((c) => c.heldOut).map((c) => c.id)).toEqual(["S4", "A4", "K4"]);
  for (const name of ["..", "a/b", "c:", "..\\x", "/tmp"]) expect(() => directory(name)).toThrow();
});
test("429 stops without retry; a lost response and a restart reconcile against the same run", async () => {
  const rows: { id: string }[] = [];
  let requests = 0;
  const entry = { key: "S1-pixelbolt", projectId: "q", planId: "p", digest: "d" } as Entry;
  const ctx = {
    run: { name: "test" },
    persist() {},
    studio: { db: { all: () => rows } },
    post: async () => {
      requests++;
      if (requests === 1) throw new Error("http_429");
      rows.push({ id: "saved" });
      throw new Error("connection_lost");
    },
  } as unknown as Bench;
  await expect(enqueue(ctx, entry)).rejects.toThrow("http_429");
  expect(requests).toBe(1);
  expect(entry.jobId).toBeUndefined();
  const old = { ...entry };
  await enqueue(ctx, entry);
  expect(entry.jobId).toBe("saved");
  await enqueue(ctx, old);
  expect(old.jobId).toBe("saved");
  await enqueue(ctx, entry);
  expect(requests).toBe(2);
  rows.length = 0;
  await expect(enqueue(ctx, entry)).rejects.toThrow("missing_execution");
  expect(requests).toBe(2);
});
test("single writer, allowing restart after a terminated process", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "pf-bench-"));
  try {
    const release = lockRun(dir);
    expect(() => lockRun(dir)).toThrow();
    release();
    const child = Bun.spawnSync([
      process.execPath,
      "-e",
      "require('node:fs').writeFileSync(" + JSON.stringify(path.join(dir, "active.lock")) + ",String(process.pid))",
    ]);
    expect(child.exitCode).toBe(0);
    lockRun(dir)();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 15000);
test("time rounding carries the error across frames", () => {
  expect(gifDelays([44, 44, 44, 44])).toEqual([40, 50, 40, 50]);
});
function vote(score: number) {
  return { scores: [2, 2, 2, 2, score], disqualified: false } as Ballot;
}
test("technical recovery, hard veto, split, median and one point threshold", () => {
  const high = vote(2),
    mid = vote(1),
    low = vote(0);
  expect(absolute(true, [high, low]).usable).toBeFalse();
  expect(absolute(true, [high, { ...mid, disqualified: true }]).usable).toBeFalse();
  expect(absolute(true, [high]).usable).toBeNull();
  expect(paired(false, true, [], [high, high])).toBe("technical_recovery");
  expect(paired(true, false, [], [])).toBe("technical_failure");
  expect(paired(true, true, [high, mid], [mid, high])).toBe("needs_third");
  expect(paired(true, true, [high, mid, mid], [mid, high, high])).toBe("win");
  expect(paired(true, true, [high, high], [mid, high])).toBe("tie");
  expect(paired(true, true, [high, high], [mid, mid])).toBe("loss");
});
test("offline reconstruction preserves missing observations, rejects tampering and never scores the same judge twice", () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), "pf-report-"));
  try {
    const item = units[0]!,
      key = item.key;
    const dir = path.join(folder, key);
    mkdirSync(dir);
    const run = { identity: "test", name: path.basename(folder), setDigest, units: {}, frozen: {} } as unknown as Run;
    for (const u of units.slice(0, 2))
      run.units[u.key] = { projectId: u.key, specHash: "s", styleHash: "x", digest: "d", jobId: "j" } as Entry;
    save(path.join(folder, "run.json"), run);
    const spec = path.join(dir, "spec.json");
    save(spec, { test: true });
    const file = path.join(dir, "case.json");
    writeFileSync(path.join(dir, "main.png"), "test");
    save(file, {
      ...run.units[key],
      key,
      setDigest,
      identity: "test",
      caseHash: sha(readFileSync(spec)),
      specApproval: counterpart(run, item.item.id),
      promptHash: sha(item.item.prompt),
      technical: true,
      revisions: [{ png: "main.png", files: { "main.png": { sha256: sha("test") } } }],
      engines: ["demo"],
      attempts: [{}],
      generation: { acp: 1, reviews: 0, correctionPrompts: 0 },
      planning: { total: 1 },
    });
    const list = units.slice(0, 2),
      rows = replay(folder, list);
    expect(rows[1]?.result).toBeUndefined();
    const o = order(folder, rows, "r1");
    expect(order(folder, rows, "r1")).toEqual(o);
    const scores = path.join(folder, "scores.json");
    save(scores, {
      reviewer: "r1",
      orderHash: o.orderHash,
      kind: "human",
      ballots: [{ ...vote(2), alias: o.pairs[0]?.alias, recognition: "round", reason: "visible" }],
    });
    expect(() => report(folder, rows, [scores, scores])).toThrow("duplicate_reviewer");
    expect(existsSync(path.join(folder, "local-data"))).toBe(false);
    writeFileSync(spec, "changed");
    expect(() => replay(folder, list)).toThrow("case_changed");
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

import { expect, test } from "bun:test";
import { creationVerdict, type Grade, type Order, type PairReview, type ScheduleEntry, type Selection } from "./creation-verdict";

// Deliberately synthetic and independent of the schedule generator, evaluator and sealed inputs.
const ids = [..."SPATIVWFBC"].flatMap(group => [1, 2, 3, 4].map(n => group + "0" + n));
const misses = ["S04", "P04", "A01", "T01", "I01", "V01", "W01", "F01"];
const oldMisses = [...misses, "A02", "T02", "B01", "C01"];
function fixture(old = oldMisses, next = misses) {
  const schedule: ScheduleEntry[] = [], orders: Order[] = [], reviews: PairReview[] = [], selections: Selection[] = [];
  for (const [i, id] of ids.entries()) {
    const grades = {} as Record<Order["side"], Grade>;
    const sequence = i % 2 ? ["B", "A"] as const : ["A", "B"] as const;
    for (const side of sequence) {
      const expected = { id, side, version: side.toLowerCase().repeat(64), lock: i.toString(16).padStart(64, "0") };
      schedule.push(expected);
      const revision = "rev_" + id + side;
      orders.push({ ...expected, result: "delivered", firstFinal: revision, delivered: revision,
        technical: true, complete: true, ms: side === "A" ? 1000 : 1200, calls: 3,
        input: 20, output: 10, cached: 5, costMicros: side === "A" ? 100 : 150, redLines: [] });
      grades[side] = { revision, required: true, noRework: true,
        scores: (side === "A" ? old : next).includes(id) ? [2, 2, 1, 1, 1] : [2, 2, 2, 1, 1] };
    }
    const left = i % 3 === 0 ? "B" : "A";
    reviews.push({ id, locked: true, left, leftScore: grades[left], rightScore: grades[left === "A" ? "B" : "A"], preference: "tie" });
  }
  return { schedule, orders, reviews, selections };
}

type Run = ReturnType<typeof fixture>;
function row(run: Run, id: string, side = "B") {
  return run.orders.find(item => item.id === id && item.side === side)!;
}
function miss(run: Run, id: string, result: "timeout" | "refused" | "failed") {
  Object.assign(row(run, id), { result, technical: false, complete: false, firstFinal: null, delivered: null });
  const review = run.reviews.find(item => item.id === id)!;
  if (review.left === "B") review.leftScore = null;
  else review.rightScore = null;
  review.preference = review.left === "A" ? "left" : "right";
}

test("all 40 first finals are paired, including failures, without pricing unknown use as zero", () => {
  const run = fixture();
  miss(run, "S04", "timeout");
  miss(run, "P04", "refused");
  row(run, "S04").ms = 600000;
  row(run, "P04").costMicros = null;
  const result = creationVerdict(run);
  expect(result.status).toBe("pass");
  expect(result.control).toMatchObject({ orders: 40, technical: 40, firstRoundA: 28, costMicros: 4000, p95Ms: 1000 });
  expect(result.candidate).toMatchObject({ orders: 40, technical: 38, firstRoundA: 32, openA: 24, heldOutA: 8,
    twoDA: 15, voxelA: 17, calls: 120, tokens: { input: 800, output: 400, cached: 200 },
    p95Ms: 1200, costMicros: null, unknownCosts: 1 });
  expect(result.paired).toEqual({ both: 28, candidateOnly: 4, controlOnly: 0, neither: 8, wins: 0, losses: 2, ties: 38, bothBad: 0 });
  expect(result.candidate.groups).toEqual({ S: 3, P: 3, A: 3, T: 3, I: 3, V: 3, W: 3, F: 3, B: 4, C: 4 });
  miss(run, "V01", "failed");
  expect(creationVerdict(run).reasons).toEqual(["technical"]);
  row(run, "V01").technical = true;
  expect(() => creationVerdict(run)).toThrow();
});

test("technical checks, completeness and each human scoring requirement apply to the chosen first final", () => {
  for (const delta of [{ required: false }, { noRework: false }, { scores: [0, 2, 2, 2, 2] }, { scores: [1, 1, 1, 2, 2] }]) {
    const run = fixture();
    Object.assign(run.reviews[0]!.leftScore!, delta);
    expect(creationVerdict(run).candidate.firstRoundA).toBe(31);
    expect(creationVerdict(run).reasons).toContain("first-round-a");
  }
  for (const field of ["complete", "technical"] as const) {
    const run = fixture();
    row(run, "T02")[field] = false;
    expect(creationVerdict(run).candidate).toMatchObject({ technical: 39, firstRoundA: 31 });
  }
  const retry = fixture();
  row(retry, "S01").firstFinal = "before-manual-retry";
  expect(creationVerdict(retry)).toMatchObject({ status: "blocked", redLines: ["S01/B/wrong-revision"] });
  const swapped = fixture();
  swapped.reviews[0]!.leftScore!.revision = swapped.reviews[0]!.rightScore!.revision;
  expect(creationVerdict(swapped).redLines).toEqual(["S01/B/wrong-revision"]);
});

test("the per-group, held-out, modality and net-improvement gates each veto an otherwise passing aggregate", () => {
  expect(creationVerdict(fixture(oldMisses, ["S01", "S02"])).reasons).toEqual(["group-S"]);
  expect(creationVerdict(fixture(oldMisses, ["S04", "P04", "I04"])).reasons).toEqual(["held-out"]);
  for (const [group, reason] of [["S", "2d-regression"], ["V", "voxel-regression"]] as const) {
    const otherHalf = group === "S" ? ids.slice(20) : ids.slice(0, 20);
    const run = fixture(otherHalf.slice(0, 6), [group + "01"]);
    expect(creationVerdict(run).reasons).toEqual([reason]);
    expect(creationVerdict(run).paired).toMatchObject({ candidateOnly: 6, controlOnly: 1 });
  }
  expect(creationVerdict(fixture(oldMisses.slice(0, -1))).reasons).toEqual(["net-gain"]);
  expect(creationVerdict(fixture(misses.slice(0, 4), [])).status).toBe("pass");
});

test("37 control As need both non-regression and more blind wins, with both-bad separate from ties", () => {
  const high = misses.slice(0, 3);
  const run = fixture(high, high);
  run.reviews[0]!.preference = "left";
  run.reviews[1]!.preference = "both-bad";
  expect(creationVerdict(run)).toMatchObject({ status: "pass", paired: { wins: 1, losses: 0, ties: 38, bothBad: 1 } });
  run.reviews[2]!.preference = "left";
  expect(creationVerdict(run).reasons).toEqual(["high-baseline"]);
  const regression = fixture(high, misses.slice(0, 4));
  regression.reviews[0]!.preference = "left";
  expect(creationVerdict(regression).reasons).toContain("high-baseline");
});

test("P95 is the 38th of all 40, not just successes, and the call ledger rejects malformed totals", () => {
  const run = fixture();
  for (const id of ["S04", "P04"]) row(run, id).ms = 600000;
  miss(run, "V01", "timeout");
  expect(creationVerdict(run).candidate).toMatchObject({ costMicros: 6000, p95Ms: 1200 });
  row(run, "V01").ms++;
  expect(creationVerdict(run).reasons).toEqual(["latency"]);
  for (const value of [-1, Number.MAX_SAFE_INTEGER, NaN, 0.1]) {
    run.orders[0]!.calls = value;
    expect(() => creationVerdict(run)).toThrow();
  }
});

test("missing pairs and unlocked reviews stay incomplete, malformed IDs or sequencing cannot be silently repaired", () => {
  const run = fixture();
  run.orders.splice(37, 1);
  expect(creationVerdict(run)).toMatchObject({ status: "incomplete", pairs: 39 });
  const unlocked = fixture();
  unlocked.reviews[0]!.locked = false;
  expect(creationVerdict(unlocked).status).toBe("incomplete");
  unlocked.reviews.shift();
  expect(creationVerdict(unlocked).status).toBe("incomplete");
  const empty = creationVerdict({ ...fixture(), orders: [], reviews: [] });
  expect(empty).toMatchObject({ status: "incomplete", pairs: 0, candidate: { costMicros: null, p95Ms: null } });
  const mutations: ((r: Run) => void)[] = [
    r => { r.orders[0]!.id = "S05"; }, r => { r.orders[1] = r.orders[0]!; },
    r => { r.reviews[1] = r.reviews[0]!; }, r => { r.reviews[0]!.leftScore!.scores[4] = 3; },
    r => { r.schedule[0]!.side = "B"; }, r => { r.schedule[1]!.lock = "f".repeat(64); },
    r => { r.schedule[3]!.version = "a"; }, r => { r.orders.reverse(); },
    r => { r.schedule.pop(); }, r => { r.reviews[0]!.leftScore = null; },
    r => { miss(r, "S01", "failed"); r.reviews[0]!.leftScore = r.reviews[0]!.rightScore; },
    r => { miss(r, "S01", "refused"); r.reviews[0]!.preference = "left"; },
    r => { miss(r, "S02", "timeout"); r.reviews[1]!.preference = "right"; },
    r => { r.schedule[3]!.lock = r.schedule[2]!.lock = r.schedule[0]!.lock; },
    r => { for (const task of r.schedule) task.version = "e".repeat(64); },
    r => { r.schedule[3]!.version = "b".repeat(64); },
  ];
  for (const mutate of mutations) {
    const input = fixture();
    mutate(input);
    expect(() => creationVerdict(input)).toThrow();
  }
});

test("scoring independently rechecks frozen request and time limits on both arms", () => {
  const run = fixture();
  const limits = { totalCalls: 240, perTask: 3, timeoutMs: 1200 };
  expect(creationVerdict({ ...run, limits }).status).toBe("pass");
  for (const override of [{ totalCalls: 239 }, { perTask: 2 }, { timeoutMs: 1199 }]) {
    expect(creationVerdict({ ...run, limits: { ...limits, ...override } }).reasons).toEqual(["budget"]);
  }
  run.orders[0]!.calls = 21;
  expect(creationVerdict(run).reasons).toEqual(["budget"]);
  run.orders[0]!.calls = 0;
  expect(() => creationVerdict(run)).toThrow();
});

test("drift, mismatched locks and any single red line on either side block all recommendations", () => {
  const run = fixture();
  run.orders[3]!.version = "c".repeat(64);
  expect(creationVerdict(run).reasons).toEqual(["version-drift"]);
  run.orders[2]!.lock = "f".repeat(64);
  expect(creationVerdict(run).redLines).toEqual(["S02/B/locked-change"]);
  for (const flag of ["unauthorized", "locked-change", "original-overwritten", "duplicate-charge", "wrong-revision"] as const) {
    const red = fixture();
    red.orders[0]!.redLines.push(flag);
    red.selections = choices("voxel", 20, 16, 15);
    expect(creationVerdict(red)).toMatchObject({ status: "blocked", recommendedEngines: [] });
  }
});

function choices(engine: string, count: number, correct: number, previous: number): Selection[] {
  return Array.from({ length: count }, (_, i) => ({
    engine, poolId: "pool-" + i, legal: ["p" + i, "q" + i], human: { pick: "p" + i },
    candidate: (i < correct ? "p" : "q") + i, control: (i < previous ? "p" : "q") + i,
  }));
}

test("recommend only engines with 20 comparable human picks, 80% hits and a strict gain", () => {
  const run = fixture();
  run.selections = [...choices("voxel", 20, 16, 15), ...choices("short", 19, 19, 0),
    ...choices("under", 20, 15, 14), ...choices("same", 20, 16, 16)];
  const other = { ...run.selections[0]! };
  run.selections.push({ ...other, poolId: "tie", human: "tie" }, { ...other, poolId: "bad", human: "both-bad" },
    { ...other, poolId: "unknown", human: null }, { ...other, poolId: "absent", human: null, legal: [], control: null, candidate: null });
  const result = creationVerdict(run);
  expect(result.recommendedEngines).toEqual(["voxel"]);
  expect(result.selection.voxel).toEqual({ clear: 20, controlHits: 15, candidateHits: 16, ties: 1, bothBad: 1,
    noPool: 1, unlabeled: 1, hitRate: 0.8, eligible: true });
  for (const change of [{}, { poolId: "extra", control: "foreign" }, { poolId: "extra", human: { pick: "foreign" } },
    { poolId: "extra", legal: ["p0", "p0"] }]) {
    expect(() => creationVerdict({ ...run, selections: [...run.selections, { ...other, ...change }] })).toThrow();
  }
});

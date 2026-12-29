import { z } from "zod";
import { open, reserved } from "./suite";

// Only opaque identifiers and measurements enter this scorer. Side A is the control.
const ids = reserved.flatMap((id, i) => [...open.slice(i * 3, i * 3 + 3).map(row => row.id), id]);
const groups = reserved.map(id => id[0]!);
const token = z.string().regex(/^[A-Za-z0-9_.@:-]{1,160}$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const side = z.enum(["A", "B"]);
const count = z.int().nonnegative();
export const limitsSchema = z.strictObject({
  totalCalls: z.int().positive().max(1600).default(1600),
  perTask: z.int().positive().max(20).default(20),
  timeoutMs: z.int().positive().max(600_000).default(600_000),
});
const mark = count.max(2);
const scheduleEntry = z.strictObject({ id: token, side, version: digest, lock: digest });
const order = scheduleEntry.extend({
  result: z.enum(["delivered", "failed", "timeout", "refused"]),
  technical: z.boolean(), complete: z.boolean(), firstFinal: token.nullable(), delivered: token.nullable(),
  calls: count, ms: count, input: count, output: count, cached: count, costMicros: count.nullable(),
  redLines: z.array(z.enum(["unauthorized", "locked-change", "original-overwritten", "duplicate-charge", "wrong-revision"])),
});
const grade = z.strictObject({
  revision: token, scores: z.tuple([mark, mark, mark, mark, mark]), required: z.boolean(), noRework: z.boolean(),
});
const pairReview = z.strictObject({
  id: token, locked: z.boolean(), left: side, leftScore: grade.nullable(), rightScore: grade.nullable(),
  preference: z.enum(["left", "right", "tie", "both-bad"]),
});
const selectionSchema = z.strictObject({
  engine: token, poolId: token, legal: z.array(token), control: token.nullable(), candidate: token.nullable(),
  human: z.union([z.strictObject({ pick: token }), z.literal("tie"), z.literal("both-bad")]).nullable(),
});
export type ScheduleEntry = z.infer<typeof scheduleEntry>;
export type Order = z.infer<typeof order>;
export type Grade = z.infer<typeof grade>;
export type PairReview = z.infer<typeof pairReview>;
export type Selection = z.infer<typeof selectionSchema>;
export type CreationEvidence = {
  limits?: z.input<typeof limitsSchema>;
  schedule: readonly ScheduleEntry[];
  orders: readonly Order[];
  reviews: readonly PairReview[];
  selections: readonly Selection[];
};

function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new Error("Q02: " + reason);
}

function total(values: number[]) {
  const sum = values.reduce((n, value) => n + value, 0);
  check(Number.isSafeInteger(sum), "usage overflow");
  return sum;
}

function scoreSelections(rows: Selection[]) {
  const byEngine = Map.groupBy(rows, row => row.engine);
  return Object.fromEntries([...byEngine.keys()].sort().map(engine => {
    const pools = new Set<string>();
    const stats = { clear: 0, controlHits: 0, candidateHits: 0, ties: 0, bothBad: 0, noPool: 0, unlabeled: 0 };
    for (const { poolId, legal, control, candidate, human } of byEngine.get(engine)!) {
      check(!pools.has(poolId), "duplicate selection pool");
      pools.add(poolId);
      if (!legal.length) {
        check(control === null && candidate === null && human === null, "choices without a legal pool");
        stats.noPool++;
        continue;
      }
      check(legal.length >= 2 && new Set(legal).size === legal.length && control && legal.includes(control) &&
        candidate && legal.includes(candidate), "selectors must use the same legal pool");
      if (human === null) stats.unlabeled++;
      else if (human === "tie") stats.ties++;
      else if (human === "both-bad") stats.bothBad++;
      else {
        check(legal.includes(human.pick), "human pick outside the pool");
        stats.clear++;
        if (control === human.pick) stats.controlHits++;
        if (candidate === human.pick) stats.candidateHits++;
      }
    }
    const eligible = stats.clear >= 20 && stats.candidateHits * 5 >= 4 * stats.clear && stats.candidateHits > stats.controlHits;
    return [engine, { ...stats, hitRate: stats.clear ? stats.candidateHits / stats.clear : null, eligible }] as const;
  }));
}

type Evaluated = { order: Order; technical: boolean; a: boolean };
function summarize(rows: Evaluated[]) {
  const passed = rows.filter(r => r.a).map(r => r.order.id);
  const times = rows.map(r => r.order.ms).sort((a, b) => a - b);
  const sum = (key: "calls" | "input" | "output" | "cached") => total(rows.map(r => r.order[key]));
  const known = rows.flatMap(({ order }) => order.costMicros === null ? [] : [order.costMicros]);
  const heldOutA = passed.filter(id => reserved.includes(id)).length;
  const voxelA = passed.filter(id => "VWFBC".includes(id[0]!)).length;
  return {
    orders: rows.length, technical: rows.filter(r => r.technical).length, firstRoundA: passed.length,
    openA: passed.length - heldOutA, heldOutA, twoDA: passed.length - voxelA, voxelA,
    groups: Object.fromEntries(groups.map(group => [group, passed.filter(id => id.startsWith(group)).length])),
    calls: sum("calls"), tokens: { input: sum("input"), output: sum("output"), cached: sum("cached") },
    costMicros: known.length === rows.length && rows.length ? total(known) : null,
    unknownCosts: rows.length - known.length, p95Ms: times[Math.ceil(times.length * 0.95) - 1] ?? null,
  };
}

// The schedule comes from the frozen plan, independently of observed order records.
export function creationVerdict(evidence: CreationEvidence) {
  const input = z.strictObject({
    limits: limitsSchema.prefault({}), schedule: z.array(scheduleEntry).length(80), orders: z.array(order).max(80),
    reviews: z.array(pairReview).max(40), selections: z.array(selectionSchema),
  }).safeParse(evidence);
  check(input.success, "invalid evidence or schedule shape");
  const { schedule, orders, reviews, selections, limits } = input.data;
  check(ids.length === 40 && new Set(ids).size === 40 && schedule[0]!.version !== schedule[1]!.version, "invalid frozen versions");
  const positions = new Map<string, number>();
  check(new Set(schedule.map(row => row.lock)).size === 40, "repeated frozen inputs");
  for (const [index, expected] of schedule.entries()) {
    const first = Math.floor(index / 2);
    const isControl = index % 2 === first % 2;
    check(expected.id === ids[first] && expected.side === (isControl ? "A" : "B"), "wrong task or AB/BA sequence");
    check(expected.version === schedule[isControl ? 0 : 1]!.version, "unstable frozen version");
    check(expected.lock === schedule[first * 2]!.lock, "unmatched frozen inputs");
    positions.set(expected.id + "/" + expected.side, index);
  }

  const labels = new Map<string, PairReview>();
  for (const review of reviews) {
    check(ids.includes(review.id) && !labels.has(review.id), "unknown or duplicate review");
    if (review.preference === "left" || review.preference === "right")
      check(review.preference === "left" ? review.leftScore : review.rightScore, "blind winner has no output");
    labels.set(review.id, review);
  }
  const reasons = new Set<string>();
  if (total(orders.map(row => row.calls)) > limits.totalCalls ||
      orders.some(row => row.calls > limits.perTask || row.ms > limits.timeoutMs)) reasons.add("budget");
  const redLines: string[] = [];
  const evaluated = new Map<string, Evaluated>();
  let previous = -1;
  for (const row of orders) {
    const key = row.id + "/" + row.side;
    const index = positions.get(key);
    check(index !== undefined && index > previous, "unknown, duplicated or out-of-order task");
    previous = index;
    const expected = schedule[index]!;
    if (row.version !== expected.version) reasons.add("version-drift");
    const flags = new Set(row.redLines);
    check(flags.size === row.redLines.length, "duplicate red line");
    if (row.lock !== expected.lock) flags.add("locked-change");
    const review = labels.get(row.id);
    const rating = review?.left === row.side ? review.leftScore : review?.rightScore;
    if (row.result === "delivered") {
      check(row.firstFinal && row.delivered && row.calls && row.ms, "missing output identity or measurements");
      if (review?.locked) check(rating, "missing grade for delivered order");
      if (row.firstFinal !== row.delivered || (rating && rating.revision !== row.delivered)) flags.add("wrong-revision");
    } else {
      check(!row.technical && !row.complete && !row.firstFinal && !row.delivered && !rating, "failed order cannot claim a delivery");
    }
    for (const flag of flags) redLines.push(key + "/" + flag);
    const technical = row.result === "delivered" && row.technical && row.complete && !flags.has("wrong-revision");
    const a = Boolean(technical && review?.locked && rating && rating.required && rating.noRework &&
      rating.scores.every(n => n > 0) && total(rating.scores) >= 8);
    evaluated.set(key, { order: row, technical, a });
  }

  const rows = [...evaluated.values()];
  const control = summarize(rows.filter(r => r.order.side === "A"));
  const candidate = summarize(rows.filter(r => r.order.side === "B"));
  const paired = { both: 0, candidateOnly: 0, controlOnly: 0, neither: 0, wins: 0, losses: 0, ties: 0, bothBad: 0 };
  let pairs = 0;
  for (const id of ids) {
    const left = evaluated.get(id + "/A"), right = evaluated.get(id + "/B");
    if (!left || !right) continue;
    pairs++;
    const review = labels.get(id);
    if (!review?.locked) continue;
    if (left.a && right.a) paired.both++;
    else if (right.a) paired.candidateOnly++;
    else if (left.a) paired.controlOnly++;
    else paired.neither++;
    if (review.preference === "tie") paired.ties++;
    else if (review.preference === "both-bad") paired.bothBad++;
    else if ((review.preference === "left") === (review.left === "B")) paired.wins++;
    else paired.losses++;
  }
  if (pairs !== 40) reasons.add("missing-pairs");
  if (reviews.length !== 40 || reviews.some(r => !r.locked)) reasons.add("missing-locked-reviews");
  const incomplete = reasons.has("missing-pairs") || reasons.has("missing-locked-reviews");
  if (redLines.length) reasons.add("red-line");
  if (!incomplete) {
    if (candidate.technical < 38) reasons.add("technical");
    if (candidate.firstRoundA < 32) reasons.add("first-round-a");
    for (const group of groups) if (candidate.groups[group]! < 3) reasons.add("group-" + group);
    if (candidate.heldOutA < 8) reasons.add("held-out");
    if (candidate.twoDA < control.twoDA) reasons.add("2d-regression");
    if (candidate.voxelA < control.voxelA) reasons.add("voxel-regression");
    if (control.firstRoundA >= 37) {
      if (candidate.firstRoundA < control.firstRoundA || paired.wins <= paired.losses) reasons.add("high-baseline");
    } else if (paired.candidateOnly - paired.controlOnly < 4) reasons.add("net-gain");
    // Compare integers to avoid rounding an overrun down to the 1.2 boundary.
    if (!control.p95Ms || candidate.p95Ms === null || BigInt(candidate.p95Ms) * 5n > BigInt(control.p95Ms) * 6n)
      reasons.add("latency");
  }
  const selection = scoreSelections(selections);
  const status = incomplete ? "incomplete" as const : reasons.size ? "blocked" as const : "pass" as const;
  const recommendedEngines = Object.keys(selection).filter(engine => status === "pass" && selection[engine]!.eligible);
  return { status, pairs, control, candidate, paired, reasons: [...reasons], redLines, selection, recommendedEngines };
}

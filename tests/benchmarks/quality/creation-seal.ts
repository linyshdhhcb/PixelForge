import { createHash, randomInt, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { canonicalDigest, canonicalJson } from "@/domain/canonical-json";
import type { Grade, PairReview } from "./creation-verdict";
import { open, openDigest, reserved } from "./suite";

// The historical aggregate is public. The independent assessor must also
// provide individual fingerprints: an aggregate cannot rule out partial reuse.
const q08 = "066d988f3ca550529c432b88ee8f87d17209b471e5130819c034fe0257f2b335";
const ids = [...open.map(item => item.id), ...reserved];
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const label = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/);
const text = z.string().trim().min(1).max(300);
const Entry = z.strictObject({ id: label, required: text });
const Exclusions = z.strictObject({
  revealed: z.array(hash).min(10), showcase: z.array(hash), tuning: z.array(hash),
});
const Pair = z.strictObject({ id: label, control: hash.nullable(), candidate: hash.nullable() });
const score = z.int().min(0).max(2);
const Mark = z.strictObject({
  revision: hash, scores: z.tuple([score, score, score, score, score]), notes: z.array(text).length(5),
  required: z.boolean(), noRework: z.boolean(),
});
const Review = z.strictObject({
  token: z.uuid(), left: Mark.nullable(), right: Mark.nullable(),
  preference: z.enum(["left", "right", "tie", "both-bad"]),
});
export type CreationExclusions = z.infer<typeof Exclusions>;
export type CreationReview = z.infer<typeof Review>;
export type CreationPair = z.infer<typeof Pair>;
export type CreationSeal = { round: string; digest: string; items: { id: string; digest: string }[] };

function check(value: unknown, reason: string): asserts value {
  if (!value) throw Error(reason);
}
function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  check(parsed.success, "invalid_creation_record");
  return parsed.data;
}

// Keep the private directory outside the reviewer handoff. Only a receipt or
// the anonymous task list should be passed to the assessor.
function directory(root: string, round: string) {
  parse(label, round);
  const dir = join(root, "creation-" + round);
  try {
    check(lstatSync(root).isDirectory() && lstatSync(dir).isDirectory(), "invalid_creation_directory");
  } catch { throw Error("invalid_creation_directory"); }
  return dir;
}

const limit = 2 * 1024 * 1024;
function save(file: string, record: unknown) {
  const bytes = canonicalJson(record);
  check(Buffer.byteLength(bytes) <= limit, "invalid_creation_record");
  try { writeFileSync(file, bytes, { flag: "wx", mode: 0o600 }); }
  catch { throw Error("creation_record_not_exclusive"); }
  return canonicalDigest(record);
}

function load<T>(file: string, digest: string): T {
  try {
    const stats = lstatSync(file);
    check(stats.isFile() && stats.size <= limit, "invalid_creation_record");
    const raw = readFileSync(file);
    check(createHash("sha256").update(raw).digest("hex") === digest, "invalid_creation_digest");
    return JSON.parse(raw.toString("utf8"));
  } catch { throw Error("missing_or_changed_creation_record"); }
}

export function creationFingerprint(value: string) {
  const normalized = value.normalize("NFKC").toLowerCase().replace(/[\p{P}\p{Z}\p{Cf}\s]/gu, "");
  check(normalized, "empty_creation_fingerprint");
  return canonicalDigest(normalized);
}

/** Use one private root across rounds, including abandoned and leaked draws.
 * No selection, redraw, external request or authorisation is implicit here. */
export function sealCreation(root: string, round: string, held: z.infer<typeof Entry>[], exclusions: CreationExclusions): CreationSeal {
  parse(label, round);
  const prior = parse(Exclusions, exclusions);
  check(new Set(prior.revealed).size >= reserved.length, "incomplete_creation_exclusions");
  const blocked = new Set([...prior.revealed, ...prior.showcase, ...prior.tuning,
    ...open.flatMap(item => [item.required, item.brief.prompt].map(creationFingerprint))]);
  const input = parse(z.array(Entry).length(reserved.length), held);
  const claims: string[] = [];
  const tasks = reserved.map(id => {
    const item = input.find(row => row.id === id);
    check(item, "missing_creation_category");
    const ref = open.find(row => row.id[0] === id[0])!;
    const required = item.required;
    const prompt = ref.brief.prompt.replace(ref.required, () => required);
    for (const key of [required, prompt].map(creationFingerprint)) {
      check(!blocked.has(key), "reused_creation_holdout");
      blocked.add(key);
      claims.push(key);
    }
    return { ...ref, id, required, brief: { ...ref.brief, prompt } };
  });
  const legacy = JSON.stringify({ openDigest, held: tasks });
  check(createHash("sha256").update(legacy).digest("hex") !== q08, "reused_creation_holdout");
  const items = tasks.map(task => ({ id: task.id, digest: canonicalDigest(task) }));
  check(!claims.some(key => existsSync(join(root, "used-" + key))), "reused_creation_holdout");
  try {
    check(lstatSync(root).isDirectory(), "invalid_creation_directory");
    mkdirSync(join(root, "creation-" + round), { mode: 0o700 });
  } catch { throw Error("creation_round_not_exclusive"); }
  const dir = directory(root, round);
  // A competing or interrupted draw never makes a claimed item reusable.
  for (const key of claims.sort()) save(join(root, "used-" + key), { round });
  const digest = save(join(dir, "holdout.json"), {
    version: "creation-seal/1", round, openDigest, exclusions: canonicalDigest(prior), tasks,
  });
  return { round, digest, items };
}

function verifiedDirectory(root: string, seal: CreationSeal) {
  const dir = directory(root, seal.round);
  const saved = load<{ round: string; openDigest: string; tasks: { id: string }[] }>(join(dir, "holdout.json"), seal.digest);
  check(saved.round === seal.round && saved.openDigest === openDigest && saved.tasks.length === reserved.length &&
    saved.tasks.every((task, i) => task.id === reserved[i]) &&
    canonicalDigest(saved.tasks.map(task => ({ id: task.id, digest: canonicalDigest(task) }))) === canonicalDigest(seal.items),
    "invalid_creation_seal");
  return dir;
}

export function verifyCreationSeal(root: string, seal: CreationSeal) {
  verifiedDirectory(root, seal);
  return seal.digest;
}

type Mapping = { id: string; token: string; candidateLeft: boolean; left: string | null; right: string | null };

export function blindCreation(root: string, seal: CreationSeal, pairs: CreationPair[]) {
  const dir = verifiedDirectory(root, seal);
  const orders = parse(z.array(Pair).length(ids.length), pairs);
  check(new Set(orders.map(p => p.id)).size === ids.length && orders.every(p => ids.includes(p.id)), "invalid_creation_pairs");
  for (let i = orders.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [orders[i], orders[j]] = [orders[j]!, orders[i]!];
  }
  const rows = orders.map(({ id, control, candidate }) => {
    const candidateLeft = randomInt(2) === 1;
    return { id, token: randomUUID(), candidateLeft,
      left: candidateLeft ? candidate : control, right: candidateLeft ? control : candidate };
  });
  const digest = save(join(dir, "mapping.json"), { seal: seal.digest, rows });
  return { digest, rows: rows.map(({ token, left, right }) => ({ token, left, right })) };
}

function mapping(dir: string, seal: CreationSeal, blindDigest: string) {
  const saved = load<{ seal: string; rows: Mapping[] }>(join(dir, "mapping.json"), blindDigest);
  check(saved.seal === seal.digest, "invalid_creation_mapping");
  return saved.rows;
}

function validateReviews(rows: Mapping[], reviews: CreationReview[]) {
  const votes = parse(z.array(Review).length(ids.length), reviews);
  const byToken = new Map(votes.map(vote => [vote.token, vote]));
  for (const { token, left, right } of rows) {
    const vote = byToken.get(token);
    check(vote && (vote.left?.revision ?? null) === left && (vote.right?.revision ?? null) === right,
      "missing_or_mismatched_creation_review");
    if (vote.preference === "left" || vote.preference === "right") check(vote[vote.preference], "missing_creation_choice");
  }
  return byToken;
}

export function lockCreationReviews(root: string, seal: CreationSeal, blindDigest: string, reviews: CreationReview[]) {
  const dir = verifiedDirectory(root, seal);
  const rows = mapping(dir, seal, blindDigest);
  const votes = [...validateReviews(rows, reviews).values()];
  return save(join(dir, "reviews.json"), { blindDigest, votes });
}

function grade(mark: CreationReview["left"]): Grade | null {
  if (!mark) return null;
  const { revision, scores, required, noRework } = mark;
  return { revision, scores, required, noRework };
}

export function revealCreation(root: string, seal: CreationSeal, blindDigest: string, reviewDigest: string): PairReview[] {
  const dir = verifiedDirectory(root, seal);
  const review = load<{ blindDigest: string; votes: CreationReview[] }>(join(dir, "reviews.json"), reviewDigest);
  check(review.blindDigest === blindDigest, "invalid_creation_review_lock");
  const rows = mapping(dir, seal, blindDigest);
  const byToken = validateReviews(rows, review.votes);
  return rows.map(({ id, token, candidateLeft }) => {
    const { left, right, preference } = byToken.get(token)!;
    return { id, locked: true, left: candidateLeft ? "B" : "A", leftScore: grade(left), rightScore: grade(right), preference };
  });
}

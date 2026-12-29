import { expect, test } from "bun:test";
import { appendFileSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { canonicalDigest } from "@/domain/canonical-json";
import {
  blindCreation, creationFingerprint, lockCreationReviews, revealCreation, sealCreation, verifyCreationSeal,
  type CreationPair, type CreationReview,
} from "./creation-seal";
import { open, reserved } from "./suite";

function isolated(check: (root: string) => void) {
  const base = resolve(tmpdir());
  const root = mkdtempSync(join(base, "pf-creation-seal-"));
  try { check(root); }
  finally {
    if (dirname(resolve(root)) !== base || !basename(root).startsWith("pf-creation-seal-")) throw Error("Invalid fixture root");
    rmSync(root, { recursive: true, force: true });
  }
}

const held = (tag = "one") => reserved.map(id => ({ id, required: "Synthetic " + id + " " + tag }));
const excluded = {
  revealed: held("prior").map(item => creationFingerprint(item.required)),
  showcase: [creationFingerprint("Synthetic exhibit")],
  tuning: [creationFingerprint("Synthetic tuning")],
};
const pairs: CreationPair[] = [...open.map(task => task.id), ...reserved].map((id, i) => ({
  id, control: i ? canonicalDigest({ id, on: "A" }) : null,
  candidate: i > 1 ? canonicalDigest({ id, on: "B" }) : null,
}));

function rate(rows: ReturnType<typeof blindCreation>["rows"]): CreationReview[] {
  function mark(revision: string | null): CreationReview["left"] {
    return revision && revision.length === 64 ? {
      revision, scores: [2, 2, 1, 2, 2], required: true, noRework: true,
      notes: ["synthetic order", "synthetic edge", "synthetic shade", "synthetic seam", "synthetic origin"],
    } : null;
  }
  return rows.map(({ token, left, right }) => ({
    token, left: mark(left), right: mark(right), preference: left ? "left" : right ? "right" : "both-bad",
  }));
}

test("exclusive receipts reveal no text and reject a second draw, reused items and modified seal files", () => isolated(root => {
  const seal = sealCreation(root, "first", held(), excluded);
  expect(verifyCreationSeal(root, seal)).toBe(seal.digest);
  expect(seal.items.map(item => item.id)).toEqual(reserved);
  expect(JSON.stringify(seal)).not.toContain("Synthetic");
  expect(() => sealCreation(root, "first", held("two"), excluded)).toThrow("not_exclusive");
  const next = held("two");
  next[8]!.required = held()[3]!.required.replace("Synthetic", "SYNTHETIC - ");
  expect(() => sealCreation(root, "second", next, excluded)).toThrow("reused_creation_holdout");
  expect(sealCreation(root, "second", held("two"), excluded).digest).not.toBe(seal.digest);
  expect(() => verifyCreationSeal(root, { ...seal, items: seal.items.slice(1) })).toThrow();
  appendFileSync(join(root, "creation-first", "holdout.json"), " ");
  expect(() => blindCreation(root, seal, pairs)).toThrow("missing_or_changed");
}));

test("old, public, tuning and showcase material, duplicates, unsafe names and incomplete exclusions are refused", () => isolated(root => {
  for (const required of [open[0]!.required, open[20]!.brief.prompt, "Ｓynthetic Ｅxhibit！", "synthetic TUNING",
    held("prior")[8]!.required, held()[4]!.required]) {
    const entries = held();
    entries[0]!.required = required;
    expect(() => sealCreation(root, "probe", entries, excluded)).toThrow("reused_creation_holdout");
  }
  expect(() => sealCreation(root, "../escape", held(), excluded)).toThrow();
  expect(() => sealCreation(root, "probe", held().slice(1), excluded)).toThrow();
  expect(() => sealCreation(root, "probe", held(), { ...excluded, revealed: [] })).toThrow();
  expect(() => sealCreation(root, "probe", held(), { ...excluded, revealed: Array(10).fill(excluded.revealed[0]) })).toThrow();
  const duplicate = held();
  duplicate[2]!.id = reserved[0]!;
  expect(() => sealCreation(root, "probe", duplicate, excluded)).toThrow("missing_creation_category");
  expect(readdirSync(root)).toEqual([]);
}));

test("anonymous, complete and revision-bound votes are locked before either side is revealed", () => isolated(root => {
  const seal = sealCreation(root, "trial", held(), excluded);
  expect(() => blindCreation(root, seal, pairs.slice(1))).toThrow();
  expect(() => blindCreation(root, seal, [...pairs.slice(1), pairs[1]!])).toThrow();
  const deck = blindCreation(root, seal, pairs);
  expect(() => blindCreation(root, seal, pairs)).toThrow("not_exclusive");
  expect(new Set(deck.rows.map(row => row.token)).size).toBe(40);
  for (const row of deck.rows) expect(Object.keys(row).sort()).toEqual(["left", "right", "token"]);
  const reviews = rate(deck.rows).reverse();
  const lock = (votes: CreationReview[]) => lockCreationReviews(root, seal, deck.digest, votes);
  const reveal = (digest: string) => revealCreation(root, seal, deck.digest, digest);
  expect(() => reveal(deck.digest)).toThrow("missing_or_changed");
  expect(() => lock(reviews.slice(1))).toThrow();
  expect(() => lock([...reviews.slice(1), reviews[1]!])).toThrow();
  const invalid = structuredClone(reviews);
  const mark = invalid.find(review => review.left && review.right)!;
  mark.left!.scores[0] = 3;
  expect(() => lock(invalid)).toThrow();
  mark.left!.scores[0] = 2;
  mark.left!.notes[0] = " ";
  expect(() => lock(invalid)).toThrow();
  mark.left!.notes[0] = "synthetic order";
  mark.left!.revision = mark.right!.revision;
  expect(() => lock(invalid)).toThrow("mismatched");
  const blank = reviews.find(row => !row.left && !row.right)!;
  expect(() => lock(reviews.map(row => row === blank ? { ...row, preference: "left" } : row))).toThrow("missing_creation_choice");
  const digest = lock(reviews);
  expect(() => lock(reviews)).toThrow("not_exclusive");
  expect(() => reveal(seal.digest)).toThrow("missing_or_changed");
  const report = reveal(digest);
  expect(report).toHaveLength(40);
  for (const row of report) {
    const pair = pairs.find(item => item.id === row.id)!;
    expect(row.locked).toBe(true);
    expect(row.leftScore?.revision ?? null).toBe(row.left === "A" ? pair.control : pair.candidate);
    expect(row.rightScore?.revision ?? null).toBe(row.left === "B" ? pair.control : pair.candidate);
    expect(row.preference).toBe(row.leftScore ? "left" : row.rightScore ? "right" : "both-bad");
  }
  expect(JSON.stringify(report)).not.toContain("synthetic");
  appendFileSync(join(root, "creation-trial", "reviews.json"), " ");
  expect(() => reveal(digest)).toThrow("missing_or_changed");
}));

test("neither a foreign draw nor a modified private map can be used for review", () => isolated(root => {
  const first = sealCreation(root, "trial", held(), excluded);
  const other = sealCreation(root, "other", held("two"), excluded);
  const a = blindCreation(root, first, pairs);
  const b = blindCreation(root, other, pairs);
  expect(a.digest).not.toBe(b.digest);
  expect(() => lockCreationReviews(root, other, a.digest, rate(a.rows))).toThrow();
  expect(() => lockCreationReviews(root, other, b.digest, rate(a.rows))).toThrow();
  const digest = lockCreationReviews(root, first, a.digest, rate(a.rows));
  appendFileSync(join(root, "creation-trial", "mapping.json"), " ");
  expect(() => revealCreation(root, first, a.digest, digest)).toThrow("missing_or_changed");
}));

import { randomInt, randomBytes } from "node:crypto";
import path from "node:path";
import { existsSync } from "node:fs";
import { motionDir, motionUnits } from "./audit";
import { units, directory, load, save, sha, ensure } from "../quality-bench/base";
import { replay } from "../quality-bench/report";
import { lockRun } from "../quality-bench/resume";
import { inferVision, sheets } from "../quality-bench/judge";
import { ballot, paired, type Ballot } from "../quality-bench/scoring";
type Side = { candidate: boolean; alias: string };
type Pair = { i: number; sides: Side[] };
const [name, phase] = process.argv.slice(2);
ensure(name?.startsWith("motion-") && phase && ["freeze", "judge", "report"].includes(phase), "select_phase");
const dir = motionDir(name!),
  base = directory("base-v1"),
  unlock = lockRun(dir);
const cap = 24;
try {
  const before = replay(base, motionUnits),
    after = replay(dir, motionUnits);
  const rows = motionUnits.map(({ key, route }, i) => {
    const a = before[i]!.result,
      b = after[i]!.result;
    ensure(
      a?.technical &&
        b?.technical &&
        a.specHash === b.specHash &&
        a.styleHash === b.styleHash &&
        a.fingerprint === b.fingerprint,
      "not_comparable",
    );
    return {
      key,
      route,
      before: [] as Ballot[],
      after: [] as Ballot[],
      calls: b.generation.total,
      elapsedMs: b.elapsedMs,
    };
  });
  const stamp = sha(JSON.stringify([before, after].map((items) => items.map((i) => i.result!.revisions))));
  const hashes = [];
  for (const [j, model] of ["gpt-6.3-astra", "gpt-6.2-astra", "gpt-6.1-sol"].entries()) {
    const selected = rows
      .map((_, i) => i)
      .filter((i) => j < 2 || paired(true, true, rows[i]!.before, rows[i]!.after) === "needs_third");
    if (!selected.length) continue;
    const file = path.join(dir, "pairs-" + j + ".json");
    if (!existsSync(file) && phase !== "report") {
      const pairs = selected.map((i) => ({
        i,
        sides: (randomInt(2) ? [true, false] : [false, true]).map((candidate) => ({
          candidate,
          alias: randomBytes(4).toString("hex").toUpperCase(),
        })),
      }));
      for (let k = pairs.length - 1; k > 0; k--) {
        const t = randomInt(k + 1);
        [pairs[k], pairs[t]] = [pairs[t]!, pairs[k]!];
      }
      save(file, { pairs, digest: sha(JSON.stringify([stamp, model, pairs])) });
    }
    const { pairs, digest } = load<{ pairs: Pair[]; digest: string }>(file);
    ensure(
      digest === sha(JSON.stringify([stamp, model, pairs])) &&
        pairs
          .map((p) => p.i)
          .sort()
          .join() === selected.sort().join(),
      "order_changed",
    );
    hashes.push(digest);
    if (phase === "freeze") continue;
    const map = (candidate: boolean) =>
      new Map(pairs.map((p) => [rows[p.i]!.key, p.sides.find((s) => s.candidate === candidate)!.alias]));
    const a = await sheets(base, units, j === 1 ? "lilac" : "amber", map(false));
    const b = await sheets(dir, motionUnits, j === 1 ? "motion-b" : "motion-a", map(true));
    const byAlias = new Map([...a.images, ...b.images].map((s) => [s.alias, s]));
    const batches: { group: Pair[]; boards: typeof a.images; recog: string; grade: string }[] = [];
    for (let k = 0; k < pairs.length; k += 3) {
      const group = pairs.slice(k, k + 3);
      const boards = group.flatMap((p) => p.sides.map((s) => byAlias.get(s.alias)!));
      const prefix = path.join(dir, "paired-" + j + "-" + k);
      const recog = prefix + "-recognition.json",
        grade = prefix + "-grade.json";
      if (phase === "report") ensure(existsSync(recog) && existsSync(grade), "missing_ballots");
      batches.push({ group, boards, recog, grade });
    }
    const each = async <T>(fn: (group: (typeof batches)[number]) => Promise<T>) => {
      const result: T[] = [];
      for (let start = 0; start < batches.length; start += 2) {
        const current = await Promise.allSettled(batches.slice(start, start + 2).map(fn));
        for (const r of current) {
          if (r.status === "rejected") throw r.reason;
          result.push(r.value);
        }
      }
      return result;
    };
    const reads = await each((g) => inferVision(dir, g.boards, g.recog, digest, model, cap));
    const votes = await each((g) =>
      inferVision(dir, g.boards, g.grade, digest, model, cap, reads[batches.indexOf(g)], {
        failedInput: process.env.PIXELFORGE_RECONCILED_REVIEW,
        offline: phase === "report",
      }),
    );
    for (const [n, batch] of batches.entries())
      for (const pair of batch.group)
        for (const side of pair.sides) {
          const alias = side.alias;
          const vote = ballot.parse({ alias, ...reads[n]![alias], ...votes[n]![alias] });
          rows[pair.i]![side.candidate ? "after" : "before"].push(vote);
        }
  }
  if (phase === "freeze") console.log(hashes);
  else {
    const scored = rows.map((row) => {
      const metric = (v: number[]) => (v.length === 3 ? v.sort((a, b) => a - b)[1]! : (v[0]! + v[1]!) / 2);
      const score = (a: Ballot[]) => metric(a.map((b) => b.scores.reduce((s, i) => s + i, 0)));
      const delta = (i: number) =>
        metric(row.after.map((v) => v.scores[i]!)) - metric(row.before.map((v) => v.scores[i]!));
      const candidate = score(row.after),
        old = score(row.before);
      return {
        ...row,
        old,
        candidate,
        action: delta(1),
        rhythm: delta(2),
        result: paired(true, true, row.before, row.after),
        usable: candidate >= 8 && row.after.every((v) => !v.disqualified && !v.scores.includes(0)),
      };
    });
    const wins = scored.filter((r) => r.result === "win"),
      losses = scored.filter((r) => r.result === "loss").length,
      usable = scored.filter((r) => r.usable).length;
    const passes =
      wins.length >= 7 &&
      losses <= 2 &&
      usable >= 9 &&
      ["pixelbolt", "aseprite", "auto"].every((k) => wins.filter((w) => w.route === k).length >= 2);
    save(path.join(dir, "paired.json"), { hashes, stamp, scored, wins: wins.length, losses, usable, passes });
    console.table(
      scored.map(({ key, old, candidate, action, rhythm, result, usable }) => ({
        key,
        old,
        candidate,
        action,
        rhythm,
        result,
        usable,
      })),
    );
    console.log({ wins: wins.length, losses, usable, passes });
  }
} finally {
  unlock();
}

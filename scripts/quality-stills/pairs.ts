import { comparison } from "./comparison";
import { readFileSync, existsSync } from "node:fs";
import { randomBytes, randomInt } from "node:crypto";
import path from "node:path";
import sharp from "sharp";
import { directory, units, sha, save, load, ensure } from "../quality-bench/base";
import { replay } from "../quality-bench/report";
import { lockRun } from "../quality-bench/resume";
import { absolute, ballot, paired, type Ballot } from "../quality-bench/scoring";
import { inferVision } from "../quality-bench/judge";
import { candidateDirectory } from "./diagnostics";

const [name, phase] = process.argv.slice(2);
ensure(name && ["freeze", "judge", "report"].includes(phase ?? ""), "choose_review_phase");
const oldRoot = directory("base-v1"),
  dir = candidateDirectory(name);
const unlock = lockRun(dir);
const list = units.filter((u) => u.item.playback === "still");
const reviewers = ["gpt-6.3-astra", "gpt-6.2-astra", "gpt-6.1-sol"];
type Side = { alias: string; candidate: boolean; hash: string };
type Order = { digest: string; pairs: { i: number; sides: Side[] }[] };
type RecordPair = { key: string; before: Ballot[]; after: Ballot[] };
function readScore(row: RecordPair) {
  const split = paired(true, true, row.before.slice(0, 2), row.after.slice(0, 2)) === "needs_third";
  const n = split ? 3 : 2;
  const a = row.before.slice(0, n),
    b = row.after.slice(0, n);
  const metric = (values: number[]) => (n === 2 ? (values[0]! + values[1]!) / 2 : values.sort((x, y) => x - y)[1]!);
  const score = (arr: Ballot[]) => metric(arr.map((v) => v.scores.reduce((s, i) => s + i, 0)));
  const change = (i: number) => metric(b.map((v) => v.scores[i]!)) - metric(a.map((v) => v.scores[i]!));
  const result = paired(true, true, a, b);
  const usable = split
    ? score(b) >= 8 && b.every((v) => !v.disqualified && !v.scores.includes(0))
    : absolute(true, b).usable;
  ensure(usable !== null, "missing_ballots");
  return { ...row, result, old: score(a), candidate: score(b), silhouette: change(0), material: change(1), usable };
}
async function present(bytes: Buffer, size: number, alias: string) {
  const enlarged = await sharp(bytes)
    .resize(size * 4, size * 4, { kernel: "nearest" })
    .png()
    .toBuffer();
  const label = Buffer.from(
    '<svg width="380" height="32"><text x="14" y="21" font-size="16" font-family="monospace" fill="#fff">' +
      alias +
      "    1x          4x</text></svg>",
  );
  return sharp({ create: { width: 390, height: 306, channels: 3, background: "#232939" } })
    .composite([
      { input: label, top: 2, left: 0 },
      { input: bytes, top: 166 - size / 2, left: 54 - size / 2 },
      { input: enlarged, top: 166 - 2 * size, left: 245 - 2 * size },
    ])
    .png()
    .toBuffer();
}
// The two disjoint four-pair groups share one process and run lock. inferVision
// durably reserves a receipt before yielding. Drain both requests before changing phase.
async function reviewGroups<T, R>(groups: T[], fn: (group: T) => Promise<R>) {
  const done = await Promise.allSettled(groups.map(fn));
  return done.map((response) => {
    if (response.status === "rejected") throw response.reason;
    return response.value;
  });
}
async function run() {
  const before = replay(oldRoot, list),
    after = replay(dir, list);
  const data = before.map((b, i) => {
    const a = after[i]!,
      key = b.u.key;
    ensure(
      a.result?.technical &&
        b.result?.technical &&
        a.result.specHash === b.result.specHash &&
        a.result.styleHash === b.result.styleHash &&
        a.result.fingerprint === b.result.fingerprint,
      "missing_or_changed_pair",
    );
    return {
      key,
      item: b.u.item,
      sides: [oldRoot, dir].map((d, c) => ({
        candidate: Boolean(c),
        hash: sha(readFileSync(path.join(d, key, "main.png"))),
      })),
    };
  });
  const stamp = sha(JSON.stringify(data));
  const scores: RecordPair[] = list.map((u) => ({ key: u.key, before: [], after: [] }));
  const hashes = [];
  for (const [r, model] of reviewers.entries()) {
    const indexes = data
      .map((_, i) => i)
      .filter((i) => r < 2 || paired(true, true, scores[i]!.before, scores[i]!.after) === "needs_third");
    if (!indexes.length) continue;
    const file = path.join(dir, "pairs-" + r + ".json");
    if (!existsSync(file) && phase !== "report") {
      for (let i = indexes.length - 1; i > 0; i--) {
        const j = randomInt(i + 1);
        [indexes[i], indexes[j]] = [indexes[j]!, indexes[i]!];
      }
      const pairs = indexes.map((i) => {
        const sides = data[i]!.sides.map((s) => ({ ...s, alias: randomBytes(4).toString("hex").toUpperCase() }));
        if (randomInt(2)) sides.reverse();
        return { i, sides };
      });
      save(file, { pairs, digest: sha(JSON.stringify([stamp, model, pairs])) });
    }
    const order = load<Order>(file);
    ensure(
      order.digest === sha(JSON.stringify([stamp, model, order.pairs])) &&
        order.pairs
          .map((p) => p.i)
          .sort()
          .join() === indexes.sort().join(),
      "order_changed",
    );
    hashes.push(order.digest);
    if (phase === "freeze") continue;
    const panels: Buffer[] = [];
    const batches = [];
    for (let start = 0; start < indexes.length; start += 4) {
      const group = order.pairs.slice(start, start + 4),
        boards = [];
      for (const pair of group) {
        const item = data[pair.i]!;
        for (const side of pair.sides) {
          const png = readFileSync(path.join(side.candidate ? dir : oldRoot, item.key, "main.png"));
          ensure(sha(png) === side.hash, "pixel_change");
          const sheet = await present(png, item.item.size, side.alias);
          panels.push(sheet);
          boards.push({ alias: side.alias, png: sheet, brief: item.item.prompt });
        }
      }
      const prefix = path.join(dir, "paired-" + r + "-" + start);
      const recog = prefix + "-recognition.json",
        grade = prefix + "-grade.json";
      if (phase === "report") ensure(existsSync(recog) && existsSync(grade), "missing_review");
      batches.push({ group, boards, recog, grade });
    }
    const recognized = await reviewGroups(batches, async (batch) => ({
      ...batch,
      hidden: await inferVision(dir, batch.boards, batch.recog, order.digest, model, 12),
    }));
    const graded = await reviewGroups(recognized, async (batch) => ({
      ...batch,
      result: await inferVision(dir, batch.boards, batch.grade, order.digest, model, 12, batch.hidden),
    }));
    for (const { group, hidden, result } of graded) {
      for (const pair of group)
        for (const { alias, candidate } of pair.sides) {
          const b = ballot.parse({ alias, ...hidden[alias], ...result[alias] });
          const row = scores[pair.i]!;
          (candidate ? row.after : row.before).push(b);
        }
    }
    await sharp({ create: { width: 790, height: 310 * indexes.length, channels: 3, background: "#101422" } })
      .composite(panels.map((input, i) => ({ input, left: (i % 2) * 400, top: Math.floor(i / 2) * 310 })))
      .png()
      .toFile(path.join(dir, "blind-" + r + ".png"));
  }
  if (phase === "freeze") {
    console.log("frozen", hashes);
    return;
  }
  const rows = scores.map(readScore);
  const wins = rows.filter((r) => r.result === "win");
  const losses = rows.filter((r) => r.result === "loss").length,
    usable = rows.filter((r) => r.usable).length;
  const holdout = rows.filter((r) => r.key.startsWith("S4-"));
  const passes =
    wins.length >= 5 &&
    losses <= 1 &&
    usable >= 6 &&
    ["pixelbolt", "aseprite"].every((route) => wins.filter((w) => w.key.endsWith(route)).length >= 2) &&
    holdout.some((r) => r.usable) &&
    holdout.every((r) => r.candidate >= r.old - 1 && r.after.every((v) => !v.disqualified && !v.scores.includes(0)));
  save(path.join(dir, "paired.json"), { stamp, hashes, wins: wins.length, losses, usable, passes, rows });
  comparison(dir, rows, passes);
  console.table(rows.map(({ before, after, ...result }) => result));
  console.log({ wins: wins.length, losses, usable, passes });
}
try {
  await run();
} finally {
  unlock();
}

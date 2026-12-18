import path from "node:path";
import { readFileSync, existsSync, mkdirSync } from "node:fs";
import { randomBytes, randomInt } from "node:crypto";
import { qaRoot, list } from "./fixed";
import { load, save, sha, ensure, units } from "../quality-bench/base";
import { page } from "../quality-bench/report";
import { inferVision, renderBoard } from "../quality-bench/judge";
import { paired, ballot, type Ballot } from "../quality-bench/scoring";
import { lockRun } from "../quality-bench/resume";

type Frame = { rect: number[]; durationMs: number };
type Side = { i: number; right: boolean; alias: string };
type Track = { alias: string; ms: number; times: [number, number][]; elapsed?: number };
const [run, phase] = process.argv.slice(2);
ensure(run && /^live-[0-9]+$/.test(run) && phase && ["freeze", "judge", "report"].includes(phase), "args");
const name = run.replace("live", "compare"),
  dir = path.join(qaRoot, name);
mkdirSync(dir, { recursive: true });
const release = lockRun(dir);
try {
  const frozen = list.map(({ key, issue }) => {
    const label = key + (issue ? "-" + issue : ""),
      root = path.join(qaRoot, run, label);
    const item = units.find((u) => u.key === key)!.item;
    const d = load<{
      receipt: { visualAudit: { status: string; request: { source: string }; adopted: string } };
      before: { frames: Frame[] } | null;
      after: { frames: Frame[] } | null;
    }>(path.join(root, "decision.json"));
    const audit = d.receipt.visualAudit;
    function media(right: boolean) {
      const buffer = readFileSync(path.join(root, right ? "after.png" : "before.png"));
      ensure(sha(buffer) === (right ? audit.adopted : audit.request.source), "different_render");
      const frames = (right ? d.after : d.before)?.frames ?? [{ rect: [0, 0, item.size, item.size], durationMs: 0 }];
      return { src: buffer.toString("base64"), frames, prompt: item.prompt, size: item.size, playback: item.playback };
    }
    return {
      label,
      issue,
      applied: audit.status === "applied",
      media: [media(false), media(true)],
      before: [] as Ballot[],
      after: [] as Ballot[],
    };
  });
  const rows = frozen.filter((x) => x.applied);
  ensure(rows.length > 0, "no_pairs");
  const stamp = sha(JSON.stringify(rows));
  const hashes = [];
  const models = ["gpt-6.3-astra", "gpt-6.2-astra", "gpt-6.1-sol"];
  function report(final = false) {
    const cards = rows.flatMap((r) =>
      r.media.map((m, j) => ({
        ...m,
        alias: r.label + " · " + (j ? "修订" : "原稿"),
        status: final ? paired(true, true, r.before, r.after) : "待评",
        reviews: j ? r.after : r.before,
      })),
    );
    save(
      path.join(dir, "report.html"),
      page({
        cards,
        summary: {
          total: rows.length,
          technical: rows.length,
          pending: final ? 0 : rows.length,
          usable: rows.filter(
            (r) =>
              r.after.length > 0 &&
              r.after.every(
                (v) => !v.disqualified && !v.scores.includes(0) && v.scores.reduce((a, b) => a + b, 0) >= 8,
              ),
          ).length,
          calls: 16,
          blindCalls: existsSync(path.join(dir, "review-budget.json"))
            ? load<{ spent: number }>(path.join(dir, "review-budget.json")).spent
            : 0,
        },
      })
        .replace("PIXELFORGE / 01", "PIXELFORGE / 04")
        .replace("生产与规划 ", "固定集看图 "),
    );
  }
  if (phase === "freeze") report();
  for (const [j, model] of models.entries()) {
    const reviewer = "look" + j;
    const file = path.join(dir, "order-" + reviewer + ".json");
    if (!existsSync(file) && phase === "freeze") {
      const group = rows.map((_, i) => i);
      for (let k = group.length - 1; k > 0; k--) {
        const t = randomInt(k + 1);
        [group[k], group[t]] = [group[t]!, group[k]!];
      }
      const pairs = group.flatMap((i) =>
        (randomInt(2) ? [true, false] : [false, true]).map((right) => ({
          i,
          right,
          alias: randomBytes(4).toString("hex").toUpperCase(),
        })),
      );
      const orderHash = sha(JSON.stringify([stamp, model, pairs]));
      save(file, { orderHash, pairs });
      const cards = pairs.map((s) => ({ ...rows[s.i]!.media[Number(s.right)], alias: s.alias }));
      save(path.join(dir, "blind-" + reviewer + ".html"), page({ reviewer, orderHash, cards }));
    }
    const { pairs, orderHash } = load<{ pairs: Side[]; orderHash: string }>(file);
    ensure(orderHash === sha(JSON.stringify([stamp, model, pairs])), "order_changed");
    hashes.push(orderHash);
    if (phase === "freeze") continue;
    const subset = pairs.filter(
      (p) => j < 2 || paired(true, true, rows[p.i]!.before, rows[p.i]!.after) === "needs_third",
    );
    if (!subset.length) continue;
    const probe = load<{ traces: Track[]; orderHash: string; offline: boolean }>(
      path.join(dir, "playback-" + reviewer + ".json"),
    );
    ensure(probe.offline && probe.orderHash === orderHash, "not_verified");
    const groups = [];
    for (let i = 0; i < subset.length; i += 6) {
      const sides = subset.slice(i, i + 6),
        boards = [];
      for (const side of sides) {
        const media = rows[side.i]!.media[Number(side.right)]!;
        const trace = probe.traces.find((t) => t.alias === side.alias)!;
        const png = await renderBoard(media.frames, media.size, side.alias, trace, Buffer.from(media.src, "base64"));
        boards.push({ alias: side.alias, png, brief: media.prompt });
      }
      groups.push({ boards, sides, prefix: path.join(dir, reviewer + "-" + i) });
    }
    for (let batch = 0; batch < groups.length; batch += 2) {
      const done = await Promise.allSettled(
        groups.slice(batch, batch + 2).map(async ({ boards, sides, prefix }) => {
          const offline = phase === "report";
          const reads = await inferVision(dir, boards, prefix + "-identify.json", orderHash, model, 36, undefined, {
            offline,
          });
          const results = await inferVision(dir, boards, prefix + "-score.json", orderHash, model, 36, reads, {
            failedInput: process.env.PIXELFORGE_RECONCILED_REVIEW,
            offline,
          });
          for (const side of sides) {
            const alias = side.alias;
            const vote = ballot.parse({ alias, ...reads[alias], ...results[alias] });
            rows[side.i]![side.right ? "after" : "before"].push(vote);
          }
        }),
      );
      for (const r of done) if (r.status === "rejected") throw r.reason;
    }
  }
  if (phase !== "freeze") {
    const scores = rows.map(({ label, issue, before, after }) => ({
      label,
      controlled: !!issue,
      before,
      after,
      result: paired(true, true, before, after),
    }));
    const wins = scores.filter((s) => s.result === "win").length,
      losses = scores.filter((s) => s.result === "loss").length;
    ensure(!scores.some((s) => s.result === "needs_third"), "split_vote");
    save(path.join(dir, "scores.json"), {
      stamp,
      hashes,
      scores,
      wins,
      losses,
      passes: wins * 2 >= rows.length && losses === 0,
    });
    report(true);
    console.table(scores.map(({ label, result }) => ({ label, result })));
    console.log({ wins, losses });
  }
} finally {
  release();
}

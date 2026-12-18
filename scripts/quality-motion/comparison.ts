// Build an offline, unblinded view from the two archives, never from the live project.
import path from "node:path";
import { motionDir, motionUnits } from "./audit";
import { ensure, load, save, sha } from "../quality-bench/base";
import { card, page, replay } from "../quality-bench/report";
import { paired, type Ballot } from "../quality-bench/scoring";
import { existsSync } from "node:fs";

type Comparison = {
  stamp: string;
  passes: boolean;
  scored: {
    key: string;
    old: number;
    candidate: number;
    before: Ballot[];
    after: Ballot[];
    result: string;
    usable: boolean;
  }[];
};

const name = process.argv[2];
ensure(name?.startsWith("motion-"), "missing_candidate");
const dir = motionDir(name!);
const folders = [motionDir("base-v1"), dir];
const runs = folders.map((f) => replay(f, motionUnits));
const file = path.join(dir, "paired.json");
const report = existsSync(file) ? load<Comparison>(file) : undefined;
if (report) {
  ensure(
    report.scored.length === motionUnits.length &&
      report.stamp === sha(JSON.stringify(runs.map((rows) => rows.map((row) => row.result!.revisions)))),
    "mismatched_revisions",
  );
}
const cards = motionUnits.flatMap((unit, i) => {
  const rating = report?.scored[i];
  const left = runs[0]![i]!.result,
    right = runs[1]![i]!.result;
  ensure(
    left?.technical &&
      right?.technical &&
      left.specHash === right.specHash &&
      left.styleHash === right.styleHash &&
      left.fingerprint === right.fingerprint,
    "incompatible_motion",
  );
  if (rating)
    ensure(
      rating.key === unit.key && rating.result === paired(true, true, rating.before, rating.after),
      "mismatched_score",
    );
  return runs.map((rows, side) => {
    const votes = rating ? (side ? rating.after : rating.before) : [];
    const score = rating && (side ? rating.candidate : rating.old);
    const label = side ? "新版" : "原版";
    return {
      ...card(folders[side]!, rows[i]!, unit.key + " · " + label, false),
      reviews: votes,
      status: !rating
        ? "技术通过，盲评未完成"
        : !side
          ? "基线"
          : rating.result === "win"
            ? "胜"
            : rating.result === "loss"
              ? "负"
              : "平",
      score,
      usable:
        !!rating &&
        (side ? rating.usable : rating.old >= 8 && votes.every((v) => !v.disqualified && !v.scores.includes(0))),
    };
  });
});
const count = (v: string) => report?.scored.filter((r) => r.result === v).length;
const title = report
  ? "动态对照 · " +
    count("win") +
    " 胜 " +
    count("tie") +
    " 平 " +
    count("loss") +
    " 负 · " +
    (report.passes ? "达标" : "未达标")
  : "动态对照 · 盲评未完成";
const summary = {
  technical: motionUnits.length,
  total: motionUnits.length,
  pending: report ? 0 : motionUnits.length,
  usable: report?.scored.filter((r) => r.usable).length,
  calls: runs[1]!.reduce((n, r) => n + r.result!.generation.total, 0),
  blindCalls: load<{ spent: number }>(path.join(dir, "review-budget.json")).spent,
};
const html = page({ summary, cards })
  .replace("PIXELFORGE / 01", "PIXELFORGE / 03　·　原版在前，新版在后")
  .replace("<h1>画质对照</h1>", "<h1>" + title + "</h1>")
  .replace("生产与规划 ", "新版生产 ")
  .replace(
    "</style>",
    "article:nth-child(even){border-color:#539e98} @media(max-width:1050px){article:nth-child(odd):not(:first-child){margin-top:22px}}</style>",
  );
save(path.join(dir, "comparison.html"), html);
console.log(title, sha(html));

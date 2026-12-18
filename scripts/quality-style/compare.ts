import path from "node:path";
import { existsSync, readFileSync, mkdirSync } from "node:fs";
import { randomBytes, randomInt } from "node:crypto";
import { load, save, sha, ensure } from "../quality-bench/base";
import { page } from "../quality-bench/report";
import { lockRun } from "../quality-bench/resume";
import { inferVision, renderBoard } from "../quality-bench/judge";
import { absolute, ballot, type Ballot } from "../quality-bench/scoring";
import type { Media } from "../quality-bench/media";
import type { PlanIR } from "@/contracts/asset-plan";
import { canonicalDigest } from "@/domain/canonical-json";
import type { StylePayload } from "@/contracts/style";

const [phase, id = "1"] = process.argv.slice(2);
ensure(["freeze", "judge", "report"].includes(phase ?? "") && /^[1-9]\d?$/.test(id), "args");
const root = path.resolve("artifacts/qa/asset-quality/06");
const dir = path.join(root, "style-" + id);
mkdirSync(dir, { recursive: true });
const release = lockRun(dir);
type Trace = { alias: string; ms: number; times: [number, number][]; elapsed?: number };
try {
  const refs: string[] = [];
  const retained = new Set<string>();
  type Vote = { name: string; picks: boolean[]; reviews: Ballot[] };
  type Spec = { prompt: string; plan: PlanIR };
  const baseline = path.join(root, "style-3", "result.json");
  const incremental = id === "4";
  if (incremental)
    ensure(
      sha(readFileSync(baseline)) === "75cf77abaeb9e1a63368ee82ab6a645e20b660de605ec29021b816e1891820bc",
      "changed_ballots",
    );
  const prior = incremental ? load<{ results: Vote[] }>(baseline).results : null;
  const rows = ["cool", "warm"].flatMap((team, index) => {
    const set = path.join(root, team + "-" + id);
    const style = load<{ payload: StylePayload }>(path.join(set, "style.json")).payload;
    refs.push(style.lighting.lightFrom + " · " + style.palette.colors.map((c) => c.hex).join(" "));
    const spec = load<Spec>(path.join(set, "spec.json"));
    const prompts = spec.prompt.split("\n").slice(1);
    const before = path.join(root, team + "-3");
    const old = prior ? load<Spec>(path.join(before, "spec.json")) : null;
    const original = prior ? load<Media[]>(path.join(before, "approved.json")) : null;
    const slots = (s: Spec) => s.plan.slots.filter((slot) => slot.requirement === "required");
    if (old)
      ensure(
        spec.prompt === old.prompt &&
          spec.plan.styleDigest === old.plan.styleDigest &&
          canonicalDigest(style) ===
            canonicalDigest(load<{ payload: StylePayload }>(path.join(before, "style.json")).payload),
        "style_changed",
      );
    const approved = load<Media[]>(path.join(set, "approved.json"));
    ensure(approved.length === (index ? 4 : 8), "incomplete");
    return approved.map((m, i) => {
      const buffer = readFileSync(path.join(set, "set", m.png));
      ensure(sha(buffer) === m.files[m.png]?.sha256, "changed_media");
      const name = team + "-" + m.stage;
      let carried: Vote | undefined;
      if (prior && old && original) {
        const first = slots(old)[i]!,
          second = slots(spec)[i]!,
          file = original[i]!;
        ensure(first.id === second.id && file.stage === m.stage, "changed_sample");
        if (first.digest === second.digest) {
          ensure(
            m.revisionId === file.revisionId && canonicalDigest(file.files) === canonicalDigest(m.files),
            "cache_mismatch",
          );
          carried = prior.find((v) => v.name === name);
          ensure(carried && carried.picks.length === 2 && carried.reviews.length === 2, "missing_ballots");
          retained.add(name);
        } else
          ensure(
            second.spec.effectTimeline && !first.spec.effectTimeline && file.revisionId !== m.revisionId,
            "unrelated_change",
          );
      }
      return {
        index,
        name,
        picks: carried?.picks ?? ([] as boolean[]),
        reviews: carried?.reviews ?? ([] as Ballot[]),
        media: {
          src: buffer.toString("base64"),
          size: m.frames[0]!.rect[2]!,
          frames: m.frames,
          playback: m.playback,
          prompt: prompts[i]!.replace(/^\d+\. /, ""),
        },
      };
    });
  });
  if (prior) ensure(retained.size === 11, "unexpected_replacements");
  const stamp = sha(JSON.stringify([rows, refs]));
  const trials = [];
  for (const [j, model] of ["gpt-6.3-astra", "gpt-6.2-astra"].entries()) {
    const reviewer = "style" + j,
      file = path.join(dir, "order-" + reviewer + ".json");
    if (!existsSync(file) && phase === "freeze") {
      const pairs = rows.map((_, i) => ({ i, alias: randomBytes(4).toString("hex").toUpperCase() }));
      for (let k = pairs.length - 1; k > 0; k--) {
        const t = randomInt(k + 1);
        [pairs[k], pairs[t]] = [pairs[t]!, pairs[k]!];
      }
      save(file, { pairs, orderHash: sha(JSON.stringify([stamp, model, pairs])) });
    }
    const { pairs, orderHash } = load<{ pairs: { i: number; alias: string }[]; orderHash: string }>(file);
    ensure(orderHash === sha(JSON.stringify([stamp, model, pairs])), "changed_review");
    if (phase === "freeze") {
      save(
        path.join(dir, "blind-" + reviewer + ".html"),
        page({ reviewer, orderHash, cards: pairs.map(({ alias, i }) => ({ alias, ...rows[i]!.media })) }),
      );
      continue;
    }
    const probe = load<{ offline: boolean; traces: Trace[]; orderHash: string }>(
      path.join(dir, "playback-" + reviewer + ".json"),
    );
    ensure(probe.offline && probe.orderHash === orderHash, "offline_required");
    const references: [string, string] = [refs[j]!, refs[1 - j]!];
    for (let start = 0; start < 12; start += 3) {
      const sides = pairs.slice(start, start + 3).filter(({ i }) => !retained.has(rows[i]!.name));
      if (!sides.length) continue;
      const boards = await Promise.all(
        sides.map(async ({ i, alias }) => {
          const media = rows[i]!.media;
          const trace = probe.traces.find((t) => t.alias === alias)!;
          const png = await renderBoard(media.frames, media.size, alias, trace, Buffer.from(media.src, "base64"));
          return { alias, png, brief: media.prompt + "。斜俯视35度，按匿名分组对应的光源和色系评价。" };
        }),
      );
      const prefix = path.join(dir, reviewer + "-" + start);
      trials.push(async () => {
        const offline = phase === "report";
        const first = await inferVision(
          dir,
          boards,
          prefix + "-recognition.json",
          orderHash,
          model,
          incremental ? 4 : 24,
          undefined,
          { offline },
          references,
        );
        const second = await inferVision(
          dir,
          boards,
          prefix + "-grade.json",
          orderHash,
          model,
          incremental ? 4 : 24,
          first,
          { offline, failedInput: process.env.PIXELFORGE_RECONCILED_REVIEW },
          references,
        );
        for (const { i, alias } of sides) {
          const row = rows[i]!,
            read = first[alias]!;
          ensure("group" in read && !!read.group, "classification_missing");
          row.picks[j] = read.group === (row.index === j ? "A" : "B");
          row.reviews[j] = ballot.parse({ alias, recognition: read.recognition, ...second[alias] });
        }
      });
    }
  }
  for (let i = 0; i < trials.length; i += 2) {
    const done = await Promise.allSettled(trials.slice(i, i + 2).map((run) => run()));
    for (const result of done) if (result.status === "rejected") throw result.reason;
  }
  const results = rows.map(({ name, reviews, picks }) => ({ name, reviews, picks, ...absolute(true, reviews) }));
  const usable = results.filter((r) => r.usable).length;
  const budget = path.join(dir, "review-budget.json");
  const byGroup = [0, 1].map(
    (j) =>
      rows
        .filter((row) => row.index === j)
        .flatMap((row) => row.picks)
        .filter(Boolean).length,
  );
  save(
    path.join(dir, "report.html"),
    page({
      cards: rows.map((r, i) => ({
        ...r.media,
        alias: r.name,
        status: results[i]!.average ?? "待评",
        reviews: r.reviews,
      })),
      summary: {
        total: 12,
        technical: 12,
        pending: phase === "freeze" ? 12 - retained.size : 0,
        usable,
        calls: incremental ? 15 : 14,
        blindCalls: (incremental ? 16 : 0) + (existsSync(budget) ? load<{ spent: number }>(budget).spent : 0),
      },
    }).replace("PIXELFORGE / 01", "PIXELFORGE / 06"),
  );
  if (phase !== "freeze") {
    save(path.join(dir, "result.json"), {
      stamp,
      usable,
      byGroup,
      results,
      ...(prior && { inheritedFrom: "style-3", retained: [...retained] }),
    });
    console.log({ usable, byGroup });
    ensure(
      usable >= 10 && byGroup[0]! >= 12 && byGroup[1]! >= 6 && byGroup[0]! + byGroup[1]! >= 21,
      "style_gate_failed",
    );
  }
} finally {
  release();
}

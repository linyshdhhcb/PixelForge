import { existsSync, readFileSync, lstatSync } from "node:fs";
import { randomBytes, randomInt } from "node:crypto";
import path from "node:path";
import { counterpart, ensure, load, save, setDigest, sha, type Run, type Unit } from "./base";
import type { Result } from "./collect";
import { absolute, ballot, review, type Review } from "./scoring";

export function replay(dir: string, list: Unit[]) {
  const run = load<Run>(path.join(dir, "run.json"));
  ensure(run.setDigest === setDigest && run.name === path.basename(dir), "different_baseline");
  return list.map((u) => {
    const folder = path.join(dir, u.key);
    const expected = run.units[u.key];
    const filename = path.join(folder, "case.json");
    if (!existsSync(filename)) return { u };
    ensure(lstatSync(folder).isDirectory(), "invalid_directory");
    const result = load<Result>(filename);
    ensure(
      result.key === u.key &&
        result.identity === run.identity &&
        result.setDigest === setDigest &&
        expected &&
        result.jobId === expected.jobId &&
        result.projectId === expected.projectId &&
        result.digest === expected.digest &&
        result.promptHash === sha(u.item.prompt) &&
        result.specApproval === counterpart(run, u.item.id) &&
        result.caseHash === sha(readFileSync(path.join(folder, "spec.json"))),
      "case_changed",
    );
    ensure(!result.technical || result.revisions.length > 0, "missing_media");
    for (const m of result.revisions) {
      ensure(m.files[m.png] || !result.technical, "missing_media");
      for (const [file, meta] of Object.entries(m.files)) {
        ensure(/^[a-z]+\.(png|gif|json|aseprite)$/.test(file), "invalid_filename");
        const p = path.join(folder, file);
        ensure(lstatSync(p).isFile() && sha(readFileSync(p)) === meta.sha256, "media_changed");
      }
    }
    return { u, result };
  });
}
type Row = ReturnType<typeof replay>[number];
export function order(dir: string, rows: Row[], reviewer: string) {
  ensure(/^[a-zA-Z0-9_-]{2,32}$/.test(reviewer), "invalid_reviewer");
  const file = path.join(dir, "order-" + reviewer + ".json");
  const keys = rows.filter((r) => r.result?.technical).map((r) => r.u.key);
  const hash = sha(
    JSON.stringify(rows.map((r) => [r.u.key, r.result?.specApproval, r.result?.technical, r.result?.revisions])),
  );
  if (!existsSync(file)) {
    for (let i = keys.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [keys[i], keys[j]] = [keys[j]!, keys[i]!];
    }
    const pairs = keys.map((key) => ({ key, alias: randomBytes(4).toString("hex").toUpperCase() }));
    save(file, { protocol: 2, hash, pairs, orderHash: sha(JSON.stringify([reviewer, hash, pairs, 2])) });
  }
  const o = load<{ protocol?: 2; pairs: { key: string; alias: string }[]; hash: string; orderHash: string }>(file);
  ensure(
    o.hash === hash &&
      o.orderHash === sha(JSON.stringify([reviewer, hash, o.pairs, ...(o.protocol ? [o.protocol] : [])])) &&
      new Set(o.pairs.map((p) => p.alias)).size === keys.length &&
      o.pairs.length === keys.length &&
      o.pairs
        .map((p) => p.key)
        .sort()
        .join() === keys.sort().join(),
    "order_changed",
  );
  return o;
}
export function mainMedia(result: Result) {
  return result.revisions.find((m) => m.stage === "sequence") ?? result.revisions[0];
}
export function stages(r?: Result) {
  if (!r?.technical || !r.revisions.some((m) => m.stage === "sequence")) return [];
  return r.revisions
    .filter((m) => m.stage !== "sequence")
    .map((m) => ({
      stage: m.stage,
      frames: m.frames.length,
      durationMs: m.frames.reduce((n, f) => n + f.durationMs, 0),
      pngHash: m.files[m.png]!.sha256,
      gifHash: m.files[m.stage + ".gif"]!.sha256,
    }));
}
export function card(dir: string, row: Row, alias: string, blind: boolean) {
  const { u, result } = row;
  const m = result && mainMedia(result);
  return {
    alias,
    size: u.item.size,
    prompt: u.item.prompt,
    stages: stages(result).map(({ stage, frames, durationMs }) => ({ stage, frames, durationMs })),
    playback: u.item.playback,
    ...(blind
      ? {}
      : {
          key: u.key,
          engine: result?.engines[0],
          status: result?.technical ? "通过" : (result?.issues.join(", ") ?? "未归档"),
        }),
    frames: m?.frames ?? [],
    src: m?.files[m.png] ? readFileSync(path.join(dir, u.key, m.png)).toString("base64") : null,
  };
}
export function page(data: object) {
  const template = readFileSync(path.join(import.meta.dir, "viewer.html"), "utf8");
  return template.replace("/*DATA*/", () => JSON.stringify(data).replaceAll("<", "\\u003c"));
}
export function blindPage(dir: string, rows: Row[], reviewer: string) {
  ensure(
    rows.every((r) => r.result && r.result.attempts.length && r.result.finished),
    "uncollected_cases",
  );
  const { orderHash, pairs } = order(dir, rows, reviewer);
  const cards = pairs.map((p) =>
    card(
      dir,
      rows.find((r) => r.u.key === p.key)!,
      p.alias,
      true,
    ),
  );
  save(path.join(dir, "blind-" + reviewer + ".html"), page({ reviewer, orderHash, cards }));
}

function readReview(dir: string, rows: Row[], file: string) {
  const r = review.parse(load<Review>(file));
  const o = order(dir, rows, r.reviewer);
  ensure(
    o.orderHash === r.orderHash &&
      r.ballots.length === o.pairs.length &&
      o.pairs.every((p) => r.ballots.filter((b) => b.alias === p.alias).length === 1),
    "invalid_ballots",
  );
  const receipts: Array<{ model: string; phase: string; elapsedMs: number; tokens: unknown; sha256: string }> = [];
  if (r.kind === "vision") {
    for (let i = 0; i < o.pairs.length; i += 5) {
      const pair = ["recognition", "grade"].map((phase) => {
        const p = path.join(dir, "review-" + r.reviewer + "-" + i + "-" + phase + ".json");
        const item = load<{
          state: string;
          orderHash: string;
          model: string;
          elapsedMs: number;
          tokens?: { input: number; output: number; cached: number };
          response: Record<string, object>;
        }>(p);
        ensure(item.orderHash === o.orderHash && item.state === "done", "incomplete_review");
        const { model, elapsedMs, tokens } = item;
        receipts.push({ model, phase, elapsedMs, tokens: tokens ?? null, sha256: sha(readFileSync(p)) });
        return item.response;
      });
      for (const { alias } of o.pairs.slice(i, i + 5)) {
        const original = ballot.parse({ alias, ...pair[0]![alias], ...pair[1]![alias] });
        ensure(JSON.stringify(original) === JSON.stringify(r.ballots.find((b) => b.alias === alias)), "vote_changed");
      }
    }
  }
  const evidence = {
    kind: r.kind,
    id: r.reviewer,
    orderHash: r.orderHash,
    scoreHash: sha(readFileSync(file)),
    receipts,
  };
  return { r, evidence, byKey: new Map(o.pairs.map((p) => [p.key, r.ballots.find((b) => b.alias === p.alias)!])) };
}
export function report(dir: string, rows: Row[], files: string[]) {
  const run = load<Run>(path.join(dir, "run.json"));
  const reviews = files.map((file) => readReview(dir, rows, file));
  ensure(
    reviews.length <= 2 && new Set(reviews.map((t) => t.r.reviewer)).size === reviews.length,
    "duplicate_reviewer",
  );
  const table = rows.map(({ u, result: r }) => {
    const votes = reviews.flatMap((t) => t.byKey.get(u.key) ?? []);
    const technical = r?.technical === true;
    const { average, usable } = absolute(technical, votes);
    return {
      key: u.key,
      route: u.route,
      engine: r?.engines[0],
      type: u.item.playback,
      state: r?.state ?? "not_archived",
      technical,
      average,
      usable,
      draw: r ? r.generation.acp - r.generation.correctionPrompts : null,
      correct: r?.generation.correctionPrompts,
      rounds: r?.generation.correctionRounds,
      corrected: r?.generation.corrected,
      checks: r?.generation.reviews,
      patches: r?.generation.adoptedPatches,
      ms: r?.elapsedMs,
      attempts: r?.attempts.length,
      issue: !r ? "missing" : !technical ? r.issues.join("|") : average === null ? "pending_review" : "",
      votes,
      caseDigest: r ? sha(readFileSync(path.join(dir, u.key, "case.json"))) : null,
    };
  });
  const uniquePlans = Array.from(
    new Map(
      rows.flatMap(({ u, result: r }) =>
        r ? [[u.item.id, { id: u.item.id, calls: r.planning.total, ms: r.planningMs }]] : [],
      ),
    ).values(),
  );
  const summarize = (group: typeof table) => {
    const total = group.length;
    const technical = group.filter((r) => r.technical).length;
    const usable = group.filter((r) => r.usable).length;
    const pending = group.filter((r) => r.technical && r.average === null).length;
    const generation = group.reduce((n, r) => n + (r.draw ?? 0) + (r.checks ?? 0) + (r.correct ?? 0), 0);
    const generationMs = group.reduce((n, r) => n + (r.ms ?? 0), 0);
    return {
      total,
      technical,
      technicalRate: technical / total,
      usable,
      pending,
      usableRate: pending ? null : usable / total,
      generation,
      generationMs,
      productionCallsPerUsable: pending || !usable ? null : generation / usable,
      paired: null,
    };
  };
  const groups = Object.fromEntries(
    ["route", "type", "engine"].flatMap((field) => {
      const key = field as "route" | "type" | "engine";
      return Array.from(new Set(table.map((t) => t[key]))).map((v) => [
        key + "." + v,
        summarize(table.filter((t) => t[key] === v)),
      ]);
    }),
  );
  const overall = summarize(table);
  const calls = uniquePlans.reduce((n, p) => n + p.calls, 0) + overall.generation;
  const blindCalls = reviews.reduce((n, r) => n + r.evidence.receipts.length, 0);
  const output = {
    setDigest,
    run: run.name,
    environment: run.environment,
    modelServed: null,
    seed: null,
    counts: {
      ...overall,
      calls,
      blindCalls,
      productionAndPlanCallsPerUsable: !overall.pending && overall.usable ? calls / overall.usable : null,
      price: null,
    },
    reviewers: reviews.map((t) => t.evidence),
    groups,
    sequences: rows.filter((r) => stages(r.result).length).map((r) => ({ key: r.u.key, stages: stages(r.result) })),
    plans: uniquePlans,
    table,
  };
  const fields = Object.keys(table[0]!).filter((k) => k !== "votes") as (keyof (typeof table)[number])[];
  const csv = [
    fields.join(","),
    ...table.map((t) => fields.map((f) => '"' + String(t[f] ?? "").replaceAll('"', '""') + '"').join(",")),
  ].join("\r\n");
  const html = page({
    cards: rows.map((r, i) => ({
      ...card(dir, r, r.u.key, false),
      score: table[i]!.average,
      usable: table[i]!.usable,
      reviews: table[i]!.votes.map((v) => ({
        scores: v.scores,
        recognition: v.recognition,
        reason: v.reason,
        disqualified: v.disqualified,
      })),
    })),
    summary: { ...overall, calls, blindCalls },
  });
  const json = JSON.stringify(output, null, 2) + "\n";
  ensure(!/(?:[a-z]:[\\/]|\/Users\/|\/home\/|sk-[\w-]{18,}|Bearer [a-z0-9])/i.test(json + csv), "private_data");
  const prefix = rows.length === 20 ? "report" : "report-" + sha(rows.map((r) => r.u.key).join(",")).slice(0, 8);
  save(path.join(dir, prefix + ".json"), json);
  save(path.join(dir, prefix + ".csv"), "\ufeff" + csv + "\r\n");
  save(path.join(dir, prefix + ".html"), html);
  console.log(JSON.stringify({ sha256: sha(json), ...output.counts }));
}

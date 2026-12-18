import { Db } from "@/server/db/connection";
import { migrate } from "@/server/db/migrate";
import { resolvePaths } from "@/server/config";
import { Database } from "bun:sqlite";
import path from "node:path";
import { existsSync, mkdirSync, readFileSync, writeFileSync, lstatSync } from "node:fs";
import { canonicalDigest } from "@/domain/canonical-json";
import type { PlanIR } from "@/contracts/asset-plan";
import { lockedEngine } from "@/server/generation/engines/registry";
import { draftSchema, digest, type Draft, type Decision } from "@/server/generation/engines/review/evidence";
import { reviewOnce } from "@/server/generation/engines/review/service";
import { ask, type Ask } from "@/server/generation/engines/review/codex";
import { reviewOptions } from "@/server/runtime-settings";
import { ensure, load, root, save, units } from "../quality-bench/base";
import { replay } from "../quality-bench/report";
import { lockRun } from "../quality-bench/resume";
import sharp from "sharp";

export function original(key: string) {
  const unit = units.find((u) => u.key === key)!;
  const dir = path.resolve(root, unit.item.playback === "still" ? "../02/still-v5" : "../03/motion-v1");
  const row = replay(dir, [unit])[0]!.result!;
  const m = row.revisions[0]!,
    folder = path.join(dir, key);
  const { plan } = load<{ plan: PlanIR }>(path.join(folder, "spec.json"));
  const slot = plan.slots[0]!,
    engine = lockedEngine(slot.engine!, slot.spec)!;
  const db = new Database(path.join(dir, "local-data/studio.sqlite"), { readonly: true });
  try {
    const record = db
      .query("SELECT technical_report_json AS report FROM asset_revisions WHERE id=? AND project_id=?")
      .get(m.revisionId, row.projectId) as { report: string };
    const { recipe, slotDigest } = JSON.parse(record.report);
    ensure(slotDigest === slot.digest && engine, "snapshot_mismatch");
    return {
      engine,
      spec: slot.spec,
      draft: draftSchema.parse(recipe),
      revision: m.revisionId,
      source: digest(readFileSync(path.join(folder, m.png))),
    };
  } finally {
    db.close();
  }
}

function inject(d: Draft, issue: string): Decision {
  const drawing = d.drawing;
  let part: string,
    index = -1,
    op: NonNullable<Decision["patch"]>["operation"];
  if ("performance" in d) {
    part = d.performance.driver;
    const keys = d.drawing.motion!.poses;
    const values = keys.map((k) => k.changes.find((c) => c.part === part)!);
    if (issue === "small_motion") {
      op = "amplitude";
      for (const c of values) if (c?.angle) c.angle *= 0.25;
    } else {
      op = "close_loop";
      values.at(-1)!.angle = 12;
    }
  } else if (issue === "lost_reflection") {
    op = "highlight";
    const material = drawing.materials.find((m) => m.name === "amber")!;
    part = drawing.parts.find((p) => p.material === material.name)!.name;
    material.light = material.base;
    material.accent = material.base;
  } else {
    op = "uncover";
    const p = drawing.parts.find((p) => p.name === d.composition.feature)!;
    part = p.name;
    index = p.shapes.length;
    p.shapes.push({ op: "rect", tone: "ink", x: 5, y: 21, w: 33, h: 19 });
  }
  return {
    proof: "",
    findings: [{ defect: issue as Decision["findings"][number]["defect"], part, frame: 1, endFrame: 1 }],
    patch: { finding: 0, operation: op, index },
  };
}
export const list = ["pixelbolt", "aseprite"].flatMap((route) => [
  ...["S2", "S4", "A1", "A4"].map((id) => ({ key: id + "-" + route, issue: "" })),
  ...[
    ["S2", "lost_reflection"],
    ["S4", "obstruction"],
    ["A1", "small_motion"],
    ["A1", "loop_jump"],
  ].map(([id, issue]) => ({ key: id + "-" + route, issue: issue! })),
]);
export const qaRoot = path.resolve(root, "../04");
const idOf = (r: (typeof list)[number]) => r.key + (r.issue ? "-" + r.issue : "");
async function evaluate(item: (typeof list)[number], run: string, mode: string) {
  const { key, issue } = item,
    label = idOf(item);
  const { draft, engine, spec, revision, source } = original(key);
  const dataDir = path.join(qaRoot, run, label);
  mkdirSync(dataDir, { recursive: true });
  ensure(lstatSync(dataDir).isDirectory(), "linked_dir");
  const signal = AbortSignal.timeout(250000);
  const render = async (value: Draft) =>
    engine.generate(value, spec, {
      workDir: dataDir,
      signal,
      dependencies: [],
      readDependency: async () => {
        throw Error("unexpected_dependency");
      },
    });
  const old = canonicalDigest(draft);
  const expected = issue ? inject(draft, issue) : undefined;
  const first = await render(draft);
  if (!issue) ensure(digest(first.png) === source, "original_changed");
  const input = {
    key,
    revision,
    old,
    source,
    spec: canonicalDigest(spec),
    draft: canonicalDigest(draft),
    png: digest(first.png),
  };
  const fingerprint = canonicalDigest(input);
  const output = path.join(dataDir, "decision.json");
  if (existsSync(output)) {
    const prior = load<{ fingerprint: string; summary: unknown }>(output);
    ensure(fingerprint === prior.fingerprint, "fixed_input_changed");
    console.log(label, "reuse", JSON.stringify(prior.summary));
    return;
  }
  const live = mode === "live";
  const options = live ? reviewOptions().reviewer : { codexPath: "local-validation" };
  ensure(options, "missing_options");
  const once: Ask = async (proof, art, asset, settings, dir, abort) => {
    writeFileSync(path.join(dir, "sheet.png"), proof.png);
    if (!live) return { ...(expected ?? { findings: [], patch: null }), proof: proof.challenge };
    ensure(process.env.PIXELFORGE_TRIAL_MAX_PLANNER_SESSIONS === "1", "limit_per_case");
    const db = new Db(resolvePaths(dataDir).database);
    try {
      migrate(db);
    } finally {
      db.close();
    }
    const invocation = path.join(dir, "charged.json");
    writeFileSync(invocation, JSON.stringify({ input, model: settings.model, request: proof.request }), { flag: "wx" });
    const raw = await ask(proof, art, asset, settings, dir, abort);
    save(path.join(dir, "vote.json"), raw);
    return raw;
  };
  writeFileSync(path.join(dataDir, "before.png"), first.png);
  if (first.sourceFiles?.length) writeFileSync(path.join(dataDir, "before.aseprite"), first.sourceFiles[0]!.bytes);
  let trials = 0;
  const result = await reviewOnce(
    draft,
    first,
    spec,
    engine.version,
    options,
    { dataDir, signal },
    {
      render: async (d) => {
        ensure(++trials === 1, "double_trial");
        return render(d);
      },
      validate: (g) => {
        engine.inspect(g);
      },
      checkpoint: (r) => save(path.join(dataDir, "checkpoint.json"), r),
    },
    once,
  );
  const audit = result.receipt.visualAudit;
  const localized =
    !!expected && audit.decision?.findings.some((f) => f.defect === issue && f.part === expected.findings[0]!.part);
  const summary = {
    status: audit.status,
    reason: audit.reason,
    localized,
    trials,
    frames: audit.request.frames.length,
    elapsedMs: audit.elapsedMs,
    defects: audit.decision?.findings.map((f) => [f.defect, f.part]),
  };
  writeFileSync(path.join(dataDir, "after.png"), result.image.png);
  if (result.image.sourceFiles?.length)
    writeFileSync(path.join(dataDir, "after.aseprite"), result.image.sourceFiles[0]!.bytes);
  save(output, {
    fingerprint,
    input,
    summary,
    receipt: result.receipt,
    before: first.preview ?? null,
    after: result.image.preview ?? null,
  });
  console.log(label, JSON.stringify(summary));
  if (!live && issue) ensure(audit.status === "applied", "patch_fixture");
}
if (import.meta.main) {
  const [mode, run, subset] = process.argv.slice(2);
  ensure(
    mode && ["test", "live"].includes(mode) && run?.match(/^[a-z]+-[a-z0-9]+$/) && run.startsWith(mode + "-") && subset,
    "usage",
  );
  const dir = path.join(qaRoot, run!);
  mkdirSync(dir, { recursive: true });
  ensure(lstatSync(dir).isDirectory(), "linked_dir");
  const release = lockRun(dir);
  try {
    const selected = subset === "all" ? list : list.filter((r) => subset.split(",").includes(idOf(r)));
    ensure(selected.length > 0, "unknown_key");
    for (let i = 0; i < selected.length; i += 2) {
      const results = await Promise.allSettled(selected.slice(i, i + 2).map((item) => evaluate(item, run!, mode)));
      for (const r of results)
        if (r.status === "rejected") {
          console.error(r.reason);
          process.exitCode = 1;
        }
    }
  } finally {
    release();
  }
}

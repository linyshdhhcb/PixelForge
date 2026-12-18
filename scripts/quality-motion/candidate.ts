import { existsSync } from "node:fs";
import path from "node:path";
import { directory, ensure, load, selectCases, type Run } from "../quality-bench/base";
import { approval, produce } from "../quality-bench/produce";
import { lockRun } from "../quality-bench/resume";
import { openBench, freeze } from "../quality-bench/live";
import { replay, report } from "../quality-bench/report";
import { collect } from "../quality-bench/collect";
import { motionDir, motionUnits } from "./audit";
const [label, phase, set, confirm] = process.argv.slice(2);
ensure(label?.startsWith("motion-") && phase && set && ["core", "all"].includes(set), "select_set");
const chosen = selectCases(set === "core" ? "A1" : "A1,A2,A3,A4,K1,K2,K3,K4");
const list = motionUnits.filter((u) => chosen.includes(u.item));
const base = directory("base-v1"),
  old = load<Run>(path.join(base, "run.json"));
const baseline = replay(base, list);
ensure(
  baseline.every((r) => r.result?.technical),
  "missing_baseline",
);
const dir = motionDir(label!),
  unlock = lockRun(dir);
try {
  const fresh = !existsSync(path.join(dir, "run.json"));
  ensure(!fresh || (phase === "freeze" && set === "core"), "start_core");
  if (set === "all")
    ensure(
      replay(
        dir,
        list.filter((u) => u.item.id === "A1"),
      ).every((r) => r.result?.technical),
      "finish_pilot",
    );
  // 19 primary model sessions plus one deliberate impact revision in verification.
  const ctx = await openBench(dir, 20, fresh);
  try {
    for (const k of ["model", "adapterHash", "reviewer", "reviewModel", "native", "concurrency"])
      ensure(ctx.run.environment[k] === old.environment[k], "configuration_changed");
    if (phase === "freeze") {
      ensure(process.env.PIXELFORGE_DIRECTED_MOTION === "1", "enable_candidate");
      for (const item of chosen) {
        if (!ctx.run.frozen[item.id]) {
          const prev = old.frozen[item.id]!;
          ctx.run.frozen[item.id] = {
            id: item.id,
            baseProject: await ctx.create("Motion " + item.id, "auto"),
            promptHash: prev.promptHash,
            intent: prev.intent,
            status: "planned",
            notes: [],
          };
          ctx.persist();
        }
        await freeze(ctx, item);
      }
    }
    for (const { u, result } of baseline) {
      const created = ctx.run.units[u.key]!;
      ensure(
        created.specHash === result!.specHash &&
          created.styleHash === result!.styleHash &&
          created.engines.length === result!.engines.length &&
          created.engines.every((v, i) => v === result!.engines[i] + "+motion.1") &&
          created.fingerprint === result!.fingerprint,
        "incomparable_" + u.key,
      );
    }
    if (phase === "freeze") console.log("frozen", approval(ctx.run, chosen));
    else if (phase === "run") {
      await produce(ctx, chosen, confirm);
      for (const unit of list) await collect(ctx, unit);
      report(dir, replay(dir, list), []);
      console.log("production sessions", ctx.used());
    } else throw Error("choose_phase");
  } finally {
    await ctx.close();
  }
} finally {
  unlock();
}

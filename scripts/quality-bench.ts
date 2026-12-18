import { selectCases, directory, units, ensure, errorTag } from "./quality-bench/base";
import { parseArgs } from "node:util";
import { lockRun } from "./quality-bench/resume";
async function main() {
  const { values: v, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      dir: { type: "string" },
      set: { type: "string" },
      mode: { type: "string" },
      limit: { type: "string" },
      phase: { type: "string" },
      model: { type: "string" },
      reviewer: { type: "string" },
      approve: { type: "string" },
      scores: { type: "string", multiple: true },
    },
  });
  const cmd = positionals[0] ?? "plan";
  const selected = selectCases(v.set ?? "all");
  const list = units.filter((u) => selected.includes(u.item));
  const cap = Number(v.limit);
  if (cmd === "plan") {
    const estimate = list.reduce((n, u) => n + (u.item.id === "K1" ? 4 : 1), 0);
    const reviews = list.filter((u) => u.route === "aseprite").length;
    console.log(
      JSON.stringify(
        {
          cases: selected.map((s) => s.id),
          units: list.map((u) => u.key),
          planning: selected.length,
          estimatedDraws: estimate,
          optionalReviews: reviews,
          projectedSessions: selected.length + estimate + reviews,
          blindRequests: 4 * Math.ceil(list.length / 5),
          unboundedProviderTokens: true,
          maxSessions: Number.isSafeInteger(cap) && cap > 0 ? cap : null,
          acpPromptLimitPerSession: 3,
          providerTurns: null,
        },
        null,
        2,
      ),
    );
    return;
  }
  ensure(positionals.length === 1 && v.dir, "specify_a_run");
  if (cmd === "judge") {
    ensure(
      v.mode === "real" && v.set && v.model && v.reviewer && Number.isSafeInteger(cap) && cap > 0,
      "invalid_judge_options",
    );
    const dir = directory(v.dir);
    const unlock = lockRun(dir);
    try {
      const { judge } = await import("./quality-bench/judge");
      await judge(dir, list, v.reviewer, v.model, cap);
    } finally {
      unlock();
    }
    return;
  }
  if (cmd === "report" || cmd === "blind" || ((cmd === "run" || cmd === "resume") && v.mode === "replay")) {
    ensure(v.mode === "replay" && v.set && cap === 0, "use_replay_and_zero_limit");
    const dir = directory(v.dir);
    const { report, replay, blindPage } = await import("./quality-bench/report");
    const rows = replay(dir, list);
    if (cmd === "blind") {
      ensure(v.reviewer, "choose_reviewer");
      blindPage(dir, rows, v.reviewer);
    } else report(dir, rows, v.scores ?? []);
    return;
  }
  ensure(
    (cmd === "run" || cmd === "resume") && v.set && v.mode === "real" && Number.isSafeInteger(cap) && cap > 0,
    "invalid_live_options",
  );
  ensure(cmd !== "run" || v.phase === "freeze", "begin_with_freeze");
  const dir = directory(v.dir, cmd === "run");
  const unlock = lockRun(dir);
  try {
    const { openBench, freeze } = await import("./quality-bench/live");
    const ctx = await openBench(dir, cap, cmd === "run");
    try {
      if (v.phase !== "collect" && selected.some((item) => !["S1", "A1"].includes(item.id))) {
        const { replay } = await import("./quality-bench/report");
        const first = replay(
          dir,
          units.filter((u) => ["S1", "A1"].includes(u.item.id)),
        );
        ensure(
          first.every((r) => r.result?.technical && r.result.attempts.length && r.result.finished),
          "complete_core_first",
        );
      }
      const { approval, produce } = await import("./quality-bench/produce");
      if (v.phase === "freeze") {
        const queue = selected.slice();
        const tasks = Array.from({ length: Math.min(ctx.studio.config.generationConcurrency, 3) }, async () => {
          while (queue.length) {
            const item = queue.shift();
            if (item) await freeze(ctx, item);
          }
        });
        const statuses = await Promise.allSettled(tasks);
        for (const status of statuses) if (status.status === "rejected") throw status.reason;
        console.log("set approval", approval(ctx.run, selected));
      } else if (v.phase === "generate") await produce(ctx, selected, v.approve);
      else if (v.phase === "collect") {
        const { collect } = await import("./quality-bench/collect");
        for (const unit of list) await collect(ctx, unit);
        console.log("sessions", ctx.used());
      } else throw new Error("choose_freeze_generate_or_collect");
    } finally {
      await ctx.close();
    }
  } finally {
    unlock();
  }
}
main().catch((e) => {
  console.error(
    errorTag(e),
    e instanceof Error ? e.stack?.match(/(?:quality-bench[\\/][\w.-]+|quality-bench.ts):\d+:\d+/)?.[0] : "",
  );
  process.exitCode = 1;
});

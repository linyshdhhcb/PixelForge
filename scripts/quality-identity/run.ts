import { Database } from "bun:sqlite";
import path from "node:path";
import { mkdirSync, readFileSync, cpSync, copyFileSync, existsSync } from "node:fs";
import { openBench } from "../quality-bench/live";
import { enqueue, lockRun } from "../quality-bench/resume";
import { ensure, load, save, sha, type Run } from "../quality-bench/base";
import { archive, type Media } from "../quality-bench/media";
import { JobRunner } from "@/server/jobs/runner";
import { lookupAssetPlan, readRun } from "@/server/generation/planning/asset-harness";
import { inspectRun } from "@/server/generation/execution/run-quality";
import type { PlanIR } from "@/contracts/asset-plan";
import { canonicalDigest } from "@/domain/canonical-json";
import { Recipe } from "@/server/generation/engines/identity/contract";

const dir = Bun.argv[2] ?? "";
ensure(/^(main|contrast)-[1-9][0-9]?$/.test(dir), "name");
const root = path.resolve("artifacts/qa/asset-quality/07", dir);
const base = path.resolve(root, "../../06/cool-4");
const project = load<Run>(path.join(base, "run.json")).units.set!.projectId;
ensure(
  sha(readFileSync(path.join(base, "approved.json"))) ===
    "5fe780860ccb4a9e9276c2b6ba1dfc21a239b797e1b100893151e9416eb16959",
  "base_changed",
);
mkdirSync(root, { recursive: true });
const lock = lockRun(root),
  fresh = !existsSync(path.join(root, "run.json"));
const contrast = dir.startsWith("contrast");
const prompt =
  (contrast
    ? "为藏潮坊创作一名原创角色『赤砚坊主』。圆帽上镶大块红玉，粗眉长白须，身材矮壮，赤褐色长衣和宽大金色腰带，一只手举小巧的金珠。只交付三段不同的动画，南向待机循环、东向行走循环、北向单次施法。"
    : "为藏潮坊创作一名原创角色『潮坊信使』。年轻机灵的信使，蓝灰短袍、右肩铜扣、腰间青瓷瓶、斜挎方形木箱、两缕长短不同的帽带。右肩始终是角色自身右侧，背面遵守真实遮挡。四个正方向（正南 S、正东 E、正北 N、正西 W）各交付待机 idle、行走 walk、施法 cast 三种完整动作。待机和行走分别无缝循环，施法为单次。另保留东向行走原版，再增加一个东向行走的白袍版本，白色采用项目色板 #e5fff5，只换衣料颜色，原动作和所有其他部件保持不变。合计 13 段独立动画。") +
  "这是同一个 NPC，64x64 像素，透明背景。按项目既有色板及左上光源。每段动画一件成品，神态、衣褶和动作要清楚。待机有自然呼吸和次级摆动，行走有交替迈步和摆臂，施法蓄势、抬手、向前放出青金法光后自然收势。不需要另交立绘、骨骼、场景或独立特效。";
const previous = dir === "main-2" ? path.join(root, "..", "main-1") : undefined;
const original = previous ? load<{ plan: PlanIR; prompt: string }>(path.join(previous, "spec.json")) : undefined;
if (original) ensure(original.prompt === prompt, "changed_prompt");
const ctx = await openBench(root, contrast ? 16 : 30, fresh, (folder) => {
  mkdirSync(folder, { recursive: true });
  const src = path.join(previous ?? base, "local-data");
  const old = new Database(path.join(src, "studio.sqlite"), { readonly: true });
  try {
    old.query("VACUUM INTO ?").run(path.join(folder, "studio.sqlite"));
  } finally {
    old.close();
  }
  cpSync(path.join(src, "blobs"), path.join(folder, "blobs"), { recursive: true });
  copyFileSync(path.join(src, ".runtime-settings-key"), path.join(folder, ".runtime-settings-key"));
});
const { studio, run } = ctx,
  key = "set";
try {
  if (fresh) {
    const denied = load<Run>(path.join(base, "run.json")).frozen.set!.baseProject;
    run.frozen.set = { id: key, baseProject: denied, promptHash: sha(prompt), status: "planning" };
    ctx.persist();
    const info = await ctx.post<{ plan: PlanIR; planId: string }>(
      "/api/v1/projects/" + project + "/generation/asset-plans",
      {
        prompt,
        ...(original && { intent: original.plan.intent }),
        locale: "zh-CN",
        productionMode: "agent",
        budget: { maxModelRuns: 24, maxVariants: 24, maxOutputBytes: 16777216 },
      },
    );
    save(path.join(root, "spec.json"), { ...info, prompt });
    const { plan, planId } = info;
    const slots = plan.slots.filter((s) => s.requirement === "required");
    run.frozen.set = { ...run.frozen.set!, status: "planned", planId };
    run.units.set = {
      key,
      projectId: project,
      planId,
      digest: plan.digest,
      slotIds: slots.map((s) => s.id),
      expectedCalls: original ? 0 : slots.reduce((n, s) => n + (s.engine?.modelRuns ?? 0), 0),
      fingerprint: run.identity,
      specHash: canonicalDigest(slots.map((s) => s.spec)),
      styleHash: plan.styleDigest,
      engines: slots.map((s) => s.engine?.id ?? "?"),
      blocked: slots.flatMap((s) => s.blockedBy),
    };
    ctx.persist();
  }
  const e = run.units.set;
  ensure(e && run.frozen.set?.promptHash === sha(prompt), "reconcile");
  const { plan } = lookupAssetPlan(studio.db, project, e.planId);
  const slots = plan.slots.filter((s) => s.requirement === "required");
  if (original)
    ensure(
      slots.every(
        (s, i) =>
          s.id === original.plan.slots[i]?.id &&
          (s.digest !== original.plan.slots[i]?.digest) === (s.spec.character?.role === "wardrobe"),
      ),
      "unexpected_recompile",
    );
  const keys = slots.map((s) => [
    s.spec.variant.direction,
    s.spec.variant.action,
    s.spec.variant.playback,
    s.spec.character?.role,
    s.blockedBy.join("/"),
  ]);
  console.log("snapshot", ctx.used(), e.expectedCalls, keys);
  const required = contrast
    ? ["S:idle", "E:walk", "N:cast"]
    : ["S", "E", "N", "W"].flatMap((d) => ["idle", "walk", "cast"].map((a) => d + ":" + a));
  ensure(
    !e.blocked.length &&
      slots.length === (contrast ? 3 : 13) &&
      slots.every(
        (s) => s.spec.character && s.spec.variant.playback === (s.spec.variant.action === "cast" ? "once" : "loop"),
      ) &&
      required.every((k) =>
        slots.some((s) => !s.spec.variant.outfit && k === s.spec.variant.direction + ":" + s.spec.variant.action),
      ) &&
      (contrast ||
        slots.some(
          (s) =>
            s.spec.character?.role === "wardrobe" &&
            s.spec.variant.direction === "E" &&
            s.spec.variant.action === "walk" &&
            s.spec.variant.color?.toLowerCase() === "#e5fff5",
        )),
    "plan_check",
  );
  ensure(e.jobId || ctx.used() + e.expectedCalls <= run.cap, "over_budget");
  await enqueue(ctx, e);
  const runner = new JobRunner(studio, {
    workerId: "identity-" + dir,
    heartbeatMs: Math.floor(studio.queue.options.leaseMs / 3),
  });
  while (["queued", "running"].includes(studio.queue.getForProject(project, e.jobId!).state))
    if (!(await runner.runOnce())) await Bun.sleep(600);
  const result = readRun(studio, project, e.jobId!),
    qa = await inspectRun(studio, project, e.jobId!);
  const status = result.slots.map((s) => [s.id, s.executionState, qa.slots.find((q) => q.id === s.id)?.state, s.error]);
  console.log(ctx.used(), status);
  save(path.join(root, "checks.json"), status);
  const approved = [];
  mkdirSync(path.join(root, key), { recursive: true });
  for (const [i, s] of slots.entries()) {
    const a = result.slots.find((x) => x.id === s.id)?.artifact;
    if (!a) continue;
    const stage = "C" + (i + 1);
    const m: Media = {
      assetId: a.assetId,
      revisionId: a.revisionId,
      fileId: a.fileId,
      stage,
      png: stage + ".png",
      playback: "unknown",
      frames: [],
      files: {},
    };
    await archive(
      ctx,
      {
        key,
        route: "auto",
        item: { id: key, size: 64, heldOut: false, prompt, routes: ["auto"], playback: s.spec.variant.playback! },
      },
      stage,
      a,
      m,
    );
    const data = load<{
      registration: { trace: { ground: number }[]; height: number; protectedHash: string; garmentHash: string };
      character: unknown;
    }>(path.join(root, key, stage + ".json"));
    const c = Recipe.parse(data.character);
    ensure(
      Math.abs(data.registration.height - c.height) <= 2 &&
        data.registration.trace.every((f) => Math.abs(f.ground - c.pivot[1]) <= 1) &&
        c.visual?.capture.coherent,
      "qa",
    );
    approved.push({
      ...m,
      registration: data.registration,
      identity: c.identity,
      slot: s.id,
      direction: c.direction,
      action: c.action,
      costume: c.wardrobe,
      project,
      planId: e.planId,
      jobId: e.jobId,
      root: c.rootRevision ?? a.revisionId,
      parent: c.parentRevision,
    });
    save(path.join(root, "approved.json"), approved);
  }
  ensure(
    approved.length === slots.length &&
      new Set(approved.map((m) => m.identity)).size === 1 &&
      new Set(approved.map((m) => m.root)).size === 1 &&
      qa.slots.every((s) => s.state === "passed"),
    "incomplete",
  );
  if (!contrast) {
    const w = approved.find((m) => m.costume)!,
      ref = approved.find((m) => m.revisionId === w.parent)!;
    ensure(
      w.registration.protectedHash === ref.registration.protectedHash &&
        w.registration.garmentHash !== ref.registration.garmentHash &&
        canonicalDigest(w.frames) === canonicalDigest(ref.frames),
      "drift",
    );
  }
} finally {
  await ctx.close();
  lock();
}

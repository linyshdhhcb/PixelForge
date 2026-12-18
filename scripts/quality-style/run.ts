import { fromPrevious } from "./increment";
import path from "node:path";
import { mkdirSync, existsSync, readFileSync } from "node:fs";
import { createImage, encodePng, fillRect } from "@/lib/media/png";
import { canonicalDigest } from "@/domain/canonical-json";
import { getProject, getRevision, getStyleRevision } from "@/server/catalog/catalog";
import { inspectStyle } from "@/server/generation/engines/style-inspection";
import { inspectRun } from "@/server/generation/execution/run-quality";
import { lookupAssetPlan, readRun } from "@/server/generation/planning/asset-harness";
import { JobRunner } from "@/server/jobs/runner";
import type { PlanIR } from "@/contracts/asset-plan";
import { openBench } from "../quality-bench/live";
import { enqueue, lockRun } from "../quality-bench/resume";
import { archive, type Media } from "../quality-bench/media";
import { ensure, sha, save } from "../quality-bench/base";

const group = Bun.argv[2] ?? "";
ensure(/^(smoke|cool|warm)-[1-9]\d?$/.test(group), "select_group");
const root = path.resolve("artifacts/qa/asset-quality/06", group);
mkdirSync(root, { recursive: true });
const warm = group.startsWith("warm"),
  smoke = group.startsWith("smoke");
const ids = smoke ? [8] : warm ? [1, 3, 5, 8] : [1, 2, 3, 4, 5, 6, 7, 8];
const prompts = [
  "青瓷药壶，32px 静态道具，扁圆釉陶壶、翻边短嘴、拱形提梁、铜箍和木塞，釉面宽弧反光",
  "黄铜秤，32px 静态道具，基座分叉、中央指针、横梁和两只悬吊浅托盘，金属锐光",
  "萤火风铃，64px 独立循环动画道具，透光玻璃钟罩、铜悬环和细长坠签，定点悬挂，钟罩和垂签错相来回摆过中线，萤点缓缓起伏，循环无缝",
  "悬浮价签，32px 独立循环动画道具，斜切木牌大穿孔，圆形钱币铜徽，悬浮上下起落，尾绳滞后，首尾自然衔接，无数字",
  "春季灵果树，64px 静态环境素材，分叉老树干、三簇层叠的新叶树冠与三枚饱满灵果，春季单一版本，根部投影",
  "临河药铺，64px 静态独立建筑，斜俯视翘檐瓦屋顶、木窗药柜、入口悬挂药壶招牌，门高约24px，基座临水石阶，不画场景",
  "青蓝引潮术，64px 单次命中特效，单个 hit-effect，螺旋潮浪卷起、浪冠外翻发光、碎沫散去，不循环，单一完整动画",
  "药铺交易图标，32px 静态 UI 图标，药瓶与方孔铜钱相叠，负空间清楚，无边框无字",
];
function board() {
  // Original calibration chart. Four material ramps from shadow to highlight, no sprite source.
  const hex = warm
    ? [
        "271a3d",
        "513253",
        "80506a",
        "b47a70",
        "733522",
        "bf5531",
        "ec8a3f",
        "ffce72",
        "704448",
        "aa6543",
        "e7ae56",
        "fff5be",
        "7a555a",
        "ab7149",
        "eeae6c",
        "ffe3ae",
      ]
    : [
        "07122e",
        "122b50",
        "244b71",
        "457d95",
        "11545b",
        "148e89",
        "39cac0",
        "a5f9df",
        "622f32",
        "ab5e39",
        "e9ac55",
        "fff5bd",
        "1a5b68",
        "239997",
        "78e1c2",
        "e5fff5",
      ];
  const image = createImage(80, 44);
  hex.forEach((color, i) => {
    const n = parseInt(color, 16);
    const x = 2 + 19 * (warm ? i % 4 : 3 - (i % 4));
    fillRect(image, x, 2 + 10 * Math.floor(i / 4), 18, 9, [n >> 16, (n >> 8) & 255, n & 255, 255]);
  });
  return encodePng(image);
}
const language = warm
  ? "暖赭石、橙金点亮、紫灰阴影，右上侧光，釉面用陶土暖色反光"
  : "青瓷玉釉、旧铜镶边、深蓝阴影，左上侧光，青绿为主，金色只作点缀";
const prompt =
  "请一次生成以下" +
  ids.length +
  "件独立像素素材，按清单顺序，每项仅一个主产物，各项不互相依赖。保持原中文名称。统一" +
  language +
  "，35度斜俯视，服从项目严格色板，不添加色号或颜色变体；透明背景、实心像素、有节制的深色轮廓，干净留白。只按各行指定的产物形态交付。\n" +
  ids.map((v, i) => i + 1 + ". " + prompts[v - 1]).join("\n");
const fresh = !existsSync(path.join(root, "run.json"));
const unlock = lockRun(root);
const previous = !smoke && group.endsWith("-4") ? fromPrevious(root, group.replace(/-4$/, "-3")) : null;
const ctx = await openBench(
  root,
  previous ? (warm ? 5 : 10) : smoke ? 4 : group.endsWith("-1") ? (warm ? 15 : 31) : warm ? 10 : 18,
  fresh,
  previous?.setup,
);
const { studio, post, run } = ctx;
try {
  const key = "set";
  const dir = path.join(root, key);
  mkdirSync(dir, { recursive: true });
  if (fresh) {
    const p =
      previous?.run.units.set?.projectId ??
      (await ctx.create(warm ? "落照市 · 金霞铺" : smoke ? "小样" : "青岚谷 · 藏潮坊", "auto"));
    const url = "/api/v1/projects/" + p;
    if (!previous) {
      const png = board();
      await Bun.write(path.join(root, "reference.png"), png);
      const expected = getProject(studio.db, p).activeStyleRevisionId;
      await post(url + "/style/references", {
        expected,
        source: {
          type: "upload",
          name: "calibration.png",
          png: Buffer.from(png).toString("base64"),
          allowExternal: false,
          origin: "PixelForge QA · 原创四组材质色阶 " + group,
          license: "本项目和后续隔离验收使用，模型仅接收结构化色值。",
        },
        instruction: language,
        extract: true,
        strict: true,
        lightFrom: warm ? "NE" : "NW",
        angle: 35,
        height: 22,
      });
    } else ensure(prompt === previous.prompt, "prompt_changed");
    const active = getStyleRevision(studio.db, p, getProject(studio.db, p).activeStyleRevisionId!);
    save(path.join(root, "style.json"), active);
    const { plan, planId } = await post<{ plan: PlanIR; planId: string }>(url + "/generation/asset-plans", {
      prompt,
      locale: "zh-CN",
      productionMode: "agent",
      ...(previous && { intent: previous.plan.intent }),
      budget: { maxModelRuns: 24, maxVariants: 24, maxOutputBytes: 16777216 },
    });
    save(path.join(root, "spec.json"), { plan, planId, prompt });
    const slots = plan.slots.filter((s) => s.requirement === "required");
    const blocked = slots.flatMap((s) => s.blockedBy);
    const denied = previous?.run.frozen.set?.baseProject ?? (await ctx.create("隔离读取测试", "auto"));
    run.frozen[key] = { id: key, baseProject: denied, promptHash: sha(prompt), status: "planned", planId };
    run.units[key] = {
      projectId: p,
      planId,
      key,
      slotIds: slots.map((s) => s.id),
      digest: plan.digest,
      expectedCalls: previous
        ? previous.affected.length
        : slots.reduce((sum, s) => sum + (s.engine?.modelRuns ?? 0), 0),
      fingerprint: run.identity,
      specHash: canonicalDigest(slots.map((s) => s.spec)),
      styleHash: plan.styleDigest,
      engines: slots.map((s) => s.engine?.id ?? "?"),
      blocked,
    };
    ctx.persist();
  }
  const e = run.units[key];
  ensure(e && run.frozen[key]?.promptHash === sha(prompt), "reconcile_original_before_retry");
  const { projectId: p, planId } = e;
  const { plan } = lookupAssetPlan(studio.db, p, planId);
  const slots = plan.slots.filter((s) => s.requirement === "required");
  console.log(
    "frozen",
    slots.map((s) => [s.spec.name, s.spec.form, s.engine?.id, s.blockedBy]),
    "reserved",
    e.expectedCalls,
  );
  ensure(
    slots.length === ids.length &&
      slots.every(
        (s, i) =>
          s.engine &&
          s.spec.styleGuide?.references.length === 1 &&
          s.spec.palette.policy === "strict" &&
          prompts[ids[i]! - 1]!.includes(s.spec.name) &&
          s.spec.form === ([3, 4, 7].includes(ids[i]!) ? "clip" : "still"),
      ) &&
      !e.blocked.length,
    "review_spec",
  );
  if (previous) {
    ensure(previous.slots.length === slots.length && previous.plan.styleDigest === plan.styleDigest, "incomplete_copy");
    for (const [i, s] of slots.entries()) {
      const before = previous.slots[i]!;
      ensure(
        s.id === before.id && previous.affected.includes(before) === (s.digest !== before.digest),
        "unexpected_slot_change",
      );
    }
    console.log("unchanged", slots.length - previous.affected.length, "affected", previous.affected.length);
  }
  ensure(e.jobId || ctx.used() + e.expectedCalls <= run.cap, "budget");
  await enqueue(ctx, e);
  const runner = new JobRunner(studio, {
    workerId: "style-" + group,
    heartbeatMs: Math.floor(studio.queue.options.leaseMs / 3),
  });
  const job = () => studio.queue.getForProject(p, e.jobId!);
  while (["queued", "running"].includes(job().state)) if (!(await runner.runOnce())) await Bun.sleep(1000);
  const result = readRun(studio, p, e.jobId!);
  const qa = await inspectRun(studio, p, e.jobId!);
  const summary = result.slots.map((s) => [
    s.id,
    s.executionState,
    qa.slots.find((q) => q.id === s.id)?.state,
    s.error,
  ]);
  console.log(
    group,
    job().state,
    ctx.used(),
    summary.map((x) => x.slice(1)),
  );
  save(path.join(root, "checks.json"), summary);
  const approved = [];
  for (const [i, s] of slots.entries()) {
    const a = result.slots.find((x) => x.id === s.id)?.artifact;
    if (!a) continue;
    const id = ids[i]!,
      stage = "P" + id;
    const record: Media = {
      assetId: a.assetId,
      revisionId: a.revisionId,
      fileId: a.fileId,
      stage,
      png: stage + ".png",
      playback: "unknown",
      frames: [],
      files: {},
    };
    const revision = getRevision(studio.db, p, a.revisionId);
    ensure(revision.status === "approved" && revision.styleRevisionId === plan.styleRevisionId, "revision");
    await archive(
      ctx,
      {
        key,
        route: "auto",
        item: {
          id: key,
          size: s.spec.size,
          heldOut: false,
          prompt: prompts[id - 1]!,
          routes: ["auto"],
          playback: id === 7 ? "once" : [3, 4].includes(id) ? "loop" : "still",
        },
      },
      stage,
      a,
      record,
    );
    const old = previous?.approved[i];
    if (previous && old) {
      const changed = previous.affected.includes(previous.slots[i]!);
      ensure(
        changed
          ? old.revisionId !== record.revisionId
          : old.revisionId === record.revisionId && canonicalDigest(old.files) === canonicalDigest(record.files),
        "wrong_cache",
      );
    }
    const inspection = inspectStyle(s.spec, readFileSync(path.join(dir, record.png)));
    ensure(inspection?.outOfPalette === 0, "palette");
    approved.push({
      ...record,
      inspection,
      slot: s.id,
      style: plan.styleRevisionId,
      project: p,
      planId,
      jobId: e.jobId,
      usage: "PixelForge QA 07–11 隔离验收与本地复验，禁止公开或外发参考原图",
    });
    save(path.join(root, "approved.json"), approved);
  }
  ensure(approved.length === ids.length, "missing_slots");
} finally {
  await ctx.close();
  unlock();
}

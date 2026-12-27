// Offline only. Run from the repository root with bun tests/benchmarks/voxel/acceptance.ts v4 (or v5).
import { createHash } from "node:crypto";
import { lstat, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { z } from "zod";
import { cases, palette } from "./cases";

const suite = process.argv[2];
if (process.argv.length !== 3 || (suite !== "v4" && suite !== "v5")) throw Error("Choose v4 or v5");
const dir = join("artifacts", "qa", "voxel", "workflow-" + suite);
const groups = ["A", "B"] as const;
const categories = ["宝箱", "药瓶", "路灯", "树木", "建筑"];
const key = /^[AB](?:[1-9]|10)(?:-r)?$/;
const review = z.record(z.string().regex(key), z.strictObject({ ok: z.boolean(), notes: z.string().max(2000) }));
const code = z.string().regex(/^[\w@.+:*-]{1,128}$/);
const count = z.int().nonnegative();
const tokens = ["inputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens"] as const;
const metrics = z.object({
  name: code, feedback: z.boolean(), model: code, engine: code.optional(), jobId: code.optional(),
  colors: z.array(z.string()).optional(), size: count.optional(), stage: code, state: code.optional(),
  failure: z.union([code, z.array(code.nullable())]).optional(), status: code.optional(), error: code.optional(),
  ms: count, renderMs: count.nullish(), triangles: count.optional(), bytes: count.optional(),
  zip: z.object({ verified: z.boolean(), files: z.array(z.object({ path: z.string(), sha256: z.string() })).optional() }).optional(),
  events: z.array(z.object({
    name: code, ms: count.nullish(), failureKind: code.optional(), modelFingerprint: code.optional(),
    inputTokens: count.optional(), outputTokens: count.optional(), cacheReadTokens: count.optional(), cacheWriteTokens: count.optional(),
  })),
  validationFailures: z.array(z.object({ phase: code, code, path: code, count })).optional(),
});

async function read<T>(path: string, schema: z.ZodType<T>) {
  const file = join(dir, path);
  const info = await lstat(file);
  if (!info.isFile() || info.size > 2 * 1024 * 1024) throw Error("Invalid input " + path);
  const text = await readFile(file, "utf8");
  let parsed: unknown;
  try { parsed = JSON.parse(text.replace(/^\uFEFF/, "")); }
  catch { throw Error("Invalid JSON in " + path); }
  const data = schema.safeParse(parsed);
  if (!data.success) throw Error("Invalid data in " + path);
  return data.data;
}

if (!(await lstat(dir)).isDirectory()) throw Error("Expected a workflow directory");
const entries = new Set(await readdir(dir));
for (const name of entries) {
  if (/^[AB]\d/.test(name) && !key.test(name)) throw Error("Unexpected attempt. Only one -r retry is allowed.");
}
const one = await read("reviewer-1.json", review);
const two = await read("reviewer-2.json", review);
const decisions = entries.has("adjudication.json") ? await read("adjudication.json", review) : {};
const sum = (numbers: number[]) => numbers.reduce((a, b) => a + b, 0);
const measured = (values: Array<number | null | undefined>) => values.length && values.every(v => v != null) ? sum(values) : null;

async function attempt(id: string, size: number) {
  if (!(await lstat(join(dir, id))).isDirectory()) throw Error("Expected a directory for " + id);
  const m = await read(id + "/metrics.json", metrics);
  if (m.name !== id.split("-")[0] || m.feedback !== id.endsWith("-r") ||
      (m.size !== undefined && m.size !== size) || (m.colors && m.colors.join().toLowerCase() !== palette.join())) {
    throw Error("Mismatched attempt " + id);
  }
  const sessions = m.events.filter(event => event.name === "model.session");
  const modelMs = measured(sessions.map(event => event.ms));
  const renderMs = m.renderMs ?? measured(m.events.filter(event => event.name === "slot.render").map(event => event.ms));
  const verified = m.stage === "verified" && m.state === "succeeded" && m.zip?.verified !== false;
  const a = one[id], b = two[id];
  const split = !!a && !!b && a.ok !== b.ok;
  const verdict = split ? decisions[id] : undefined;
  const pending = verified && (!a || !b || (split && !verdict));
  const passed = verified && !!a && !!b && (split ? verdict?.ok === true : a.ok && b.ok);
  const failure = [m.stage, m.status, ...(Array.isArray(m.failure) ? m.failure : [m.failure]),
    ...sessions.map(event => event.failureKind), m.error, m.zip?.verified === false ? "zip_failed" : null].filter(Boolean).join(" · ");
  const result = !verified ? "工程未过 · " + failure : !a || !b ? "缺评" : pending ? "分歧待裁决" : passed ? "通过" : "未过";
  return { id, size, m, sessions, modelMs, renderMs, verified, a, b, verdict, pending, passed, result };
}

const rows = await Promise.all(groups.flatMap((group, side) => cases.map(async (pair, i) => {
  const id = group + (i + 1), size = i < 6 ? 64 : 128;
  const first = await attempt(id, size);
  const retry = entries.has(id + "-r") ? await attempt(id + "-r", size) : undefined;
  return { id, group, category: categories[Math.floor(i / 2)]!, subject: pair[side]!, first, retry, last: retry ?? first };
})));
type Row = typeof rows[number];
type Attempt = Row["first"];
const attempts = rows.flatMap(row => row.retry ? [row.first, row.retry] : [row.first]);
const available = new Set(attempts.map(run => run.id));
for (const votes of [one, two, decisions])
  if (Object.keys(votes).some(id => !available.has(id))) throw Error("Review refers to a missing attempt");

async function sheet(group: string) {
  const layers: Array<{ input: Buffer; left: number; top: number }> = [];
  const labels = ['<svg xmlns="http://www.w3.org/2000/svg" width="1114" height="1364">',
    '<rect width="100%" height="100%" fill="#f4f6f8"/><g text-anchor="middle" font-family="Arial, sans-serif" font-size="16" fill="#273448">'];
  const label = (x: number, y: number, text: string) => labels.push('<text x="' + x + '" y="' + y + '">' + text + '</text>');
  label(43, 27, group);
  for (let j = 0; j < 8; j++) label(150 + j * 128, 27, j * 45 + "°");
  for (const [index, { last }] of rows.filter(row => row.group === group).entries()) {
    const top = 42 + index * 132;
    labels.push('<rect y="' + top + '" width="1114" height="128" fill="' + (index % 2 ? "#d9dfe7" : "#e4e9ef") + '"/>');
    label(43, top + 59, last.id);
    label(43, top + 81, last.size + " px");
    if (!last.verified) { label(598, top + 70, "—"); continue; }
    const file = join(dir, last.id, "views.png");
    const info = await lstat(file);
    if (!info.isFile() || info.size > 576 * 1024) throw Error("Invalid atlas " + last.id);
    const bytes = await readFile(file);
    const hash = last.m.zip?.files?.find(entry => entry.path === "views.png")?.sha256;
    if (hash && hash !== createHash("sha256").update(bytes).digest("hex")) throw Error("Atlas digest mismatch " + last.id);
    const raw = sharp(bytes, { limitInputPixels: 1024 * 128 });
    const meta = await raw.metadata();
    if (meta.format !== "png" || meta.width !== 8 * last.size || meta.height !== last.size) throw Error("Wrong atlas size " + last.id);
    const input = last.size === 64 ? await raw.resize(1024, 128, { kernel: "nearest" }).png().toBuffer() : bytes;
    layers.push({ input, left: 86, top });
  }
  labels.push("</g></svg>");
  return sharp(Buffer.from(labels.join(""))).composite(layers).png().toBuffer();
}

function time(values: Array<number | null>) {
  const sorted = values.filter(value => value !== null).sort((a, b) => a - b);
  const n = sorted.length;
  if (!n) return "—";
  const median = (sorted[Math.floor((n - 1) / 2)]! + sorted[Math.floor(n / 2)]!) / 2;
  return median + " / " + sorted[Math.ceil(n * .95) - 1] + " (" + n + ")";
}

function usage(runs: Attempt[]) {
  const sessions = runs.flatMap(run => run.sessions);
  const missing = sessions.filter(s => tokens.some(key => s[key] === undefined)).length;
  const totals = tokens.map(key => sessions.some(s => s[key] !== undefined)
    ? sum(sessions.map(s => s[key] ?? 0)) : "—");
  return totals.join(" / ") + (missing ? "（" + missing + " 次不全）" : "");
}

const vote = (v?: { ok: boolean; notes: string }) => v ? (v.ok ? "通过 " : "未过 ") + (v.notes.trim() || "（无备注）") : "—";
const firstPass = (list: Row[]) => list.filter(row => row.first.passed).length;
const finalPass = (list: Row[]) => list.filter(row => row.last.passed).length;
const byCategory = categories.map(name => ({ name, items: rows.filter(row => row.category === name) }));
const byGroup = groups.map(name => ({ name, items: rows.filter(row => row.group === name) }));
const pending = rows.filter(row => row.last.pending).length;
const reached = finalPass(rows) >= 16 && byCategory.every(c => finalPass(c.items) >= 3) && !pending;
const doc: string[] = [];
function table(headers: string[], data: Array<Array<string | number>>) {
  const cell = (v: string | number) => String(v).replace(/[\r\n]+/g, " ").replace(/[&<>|\\*[\]\x60]/g, ch => "&#" + ch.charCodeAt(0) + ";");
  doc.push("|" + headers.join("|") + "|", "|" + headers.map(() => "---").join("|") + "|");
  for (const values of data) doc.push("|" + values.map(cell).join("|") + "|");
  doc.push("");
}
doc.push("# E 阶段 · 静态体素复测 " + suite, "",
  "**" + (reached ? "达到 AI 初审建议线" : "未达 AI 初审建议线") + "。** 首轮 " + firstPass(rows) + "/20，返修 " +
  (attempts.length - rows.length) + " 题，最终 " + finalPass(rows) + "/20。末次缺评或待裁决 " + pending + " 题。", "",
  "两份 AI 独立技术复核仅作初审，正式双人美术验收尚未完成。建议线为至少 16/20、每类至少 3/4，末次无缺评或未裁决分歧。", "",
  "工程通过取 verified 且任务成功，ZIP 校验失败不得通过。两份意见一致时采用共同结论，分歧按同次裁决，缺评或未裁决不计通过。严格使用末次，返修失败不回退。", "");
table(["组别或类别", "首轮工程", "首轮初审", "返修", "末次工程", "末次初审"],
  [...byGroup, ...byCategory, { name: "合计", items: rows }].map(({ name, items }) =>
    [name + "（" + items.length + " 题）", items.filter(row => row.first.verified).length, firstPass(items),
      items.filter(row => row.retry).length, items.filter(row => row.last.verified).length, finalPass(items)]));
doc.push("## 逐题复核", "",
  "八列从正面起每 45° 一张，180° 为背面。64 px 最近邻放大两倍，128 px 保持原尺寸。-r 表示返修，工程未过的末次留空。", "");
for (const { name, items } of byGroup) {
  doc.push("### " + name + " 组", "", "![" + name + " 组末次八向图](" + name + ".png)", "");
  table(["题号", "目标与三处特征", "网格 / 像素", "首轮", "返修", "最终"],
    items.map(r => [r.id, r.subject, r.first.size === 64 ? "32³ / 64" : "48³ / 128", r.first.result, r.retry?.result ?? "—", r.last.result]));
}
doc.push("### 逐次意见与分歧", "");
table(["题号", "AI 1", "AI 2", "裁决", "结论"], attempts.map(r => [r.id, vote(r.a), vote(r.b), vote(r.verdict), r.result]));
doc.push("## 测量", "",
  "模型 " + [...new Set(attempts.map(r => r.m.model))].join("、") + "。引擎 " + ([...new Set(attempts.map(r => r.m.engine).filter(Boolean))].join("、") || "—") + "。", "",
  "模型指纹 " + ([...new Set(attempts.flatMap(r => r.sessions.map(s => s.modelFingerprint)).filter(Boolean))].join("、") || "—") + "。", "",
  "固定色板 " + palette.join(" ") + "。", "",
  "本轮共 " + attempts.filter(r => r.verified).length + " 次工程通过，其中 " +
    attempts.filter(r => r.verified && r.m.zip?.verified && r.m.zip.files?.length === 6).length +
    " 次记录了 ZIP 内容与六文件 SHA-256 回读通过。", "",
  "统计包含失败和返修。耗时按尝试计，单位为毫秒，列出中位数 / P95（样本数），P95 按升序取第 ⌈0.95n⌉ 项。模型耗时合计各次会话，渲染只计已记录项。", "",
  "Token 依次为输入 / 输出 / 缓存读 / 缓存写，仅合计已上报值。模型会话可能计费，缺少实际账单和人工分钟数，无法核算单件费用。", "");
table(["组别", "尝试 / 会话", "Token", "全流程", "模型", "渲染"],
  [...byGroup, { name: "合计", items: rows }].map(({ name, items }) => {
    const runs = attempts.filter(run => items.some(row => row.first === run || row.retry === run));
    return [name, runs.length + " / " + sum(runs.map(r => r.sessions.length)), usage(runs),
      time(runs.map(r => r.m.ms)), time(runs.map(r => r.modelMs)), time(runs.map(r => r.renderMs))];
  }));
doc.push("六文件合计不含 ZIP。缺失项记为 —。", "");
table(["题号", "任务 ID", "Token", "全流程 / 模型 / 渲染 ms", "三角形", "字节", "工具校验失败"],
  attempts.map(r => [r.id, r.m.jobId ?? "—", usage([r]), [r.m.ms, r.modelMs ?? "—", r.renderMs ?? "—"].join(" / "),
    r.m.triangles ?? "—", r.m.bytes ?? "—", r.m.validationFailures?.map(v => [v.phase, v.code, v.path, "×" + v.count].join(" ")).join("、") || "—"]));
doc.push("离线复核命令为 bun tests/benchmarks/voxel/acceptance.ts " + suite + "，只读取本轮记录和评审文件。", "");
const images = await Promise.all(groups.map(sheet));
for (const [name, data] of [["A.png", images[0]!], ["B.png", images[1]!], ["acceptance.md", doc.join("\n")]] as const) {
  const path = join(dir, name);
  if (entries.has(name)) {
    const info = await lstat(path);
    if (!info.isFile() || info.nlink !== 1) throw Error("Invalid report destination");
  }
  await writeFile(path, data, { flag: entries.has(name) ? "w" : "wx" });
}
console.log(suite, "first", firstPass(rows), "retries", attempts.length - rows.length, "final", finalPass(rows), "pending", pending);

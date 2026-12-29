import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import { hash, official } from "@/server/starter/official";
import { open, reserved } from "./suite";

const ids = [...open.map(item => item.id), ...reserved].sort();
const groups = reserved.map(id => id[0]!);
const orderHeader = "id,version,result,stage,calls,ms,input,output,cached,startedAt,grade";
// Q08 was unblinded. Freeze only the ID-to-left-version mapping so a silent swap
// is detectable even when both sides have the same grade. Row order is immaterial.
const leftDigest = "fb01d94c92b0e4d29626c89dd6b0f170a9e1c8b3af647ba0f347e7d620534b27";

class EvidenceError extends Error {}
function check(value: unknown, message: string): asserts value {
  if (!value) throw new EvidenceError(message);
}

function parseOrders(csv: string) {
  const [header, ...lines] = csv.trimEnd().split(/\r?\n/);
  check(header === orderHeader, "orders.csv 表头不符");
  type Order = { id: string; stage: string; grade: string; calls: number; ms: number; input: number; output: number; cached: number };
  const orders = new Map<string, Order>();
  for (const [index, line] of lines.entries()) {
    const at = "orders.csv 第 " + (index + 2) + " 行";
    const fields = line.split(",");
    const [id, version, result, stage, calls, ms, input, output, cached, startedAt, grade] = fields;
    check(fields.length === 11 && id && ids.includes(id) && (version === "1" || version === "2"), at + " 题号或版本无效");
    check(grade && /^[ABC]$/.test(grade), at + " 等级无效");
    check(
      (result === "delivered" && stage === "delivered") ||
      (result === "failed" && (stage === "produce" || stage === "submit") && grade === "C"),
      at + " 结果、阶段或等级冲突",
    );
    check(startedAt && Number.isFinite(Date.parse(startedAt)) && new Date(startedAt).toISOString() === startedAt, at + " 时间无效");
    const integer = (s?: string) => {
      check(s && /^(0|[1-9]\d*)$/.test(s) && Number.isSafeInteger(Number(s)), at + " 用量或耗时无效");
      return Number(s);
    };
    const key = id + "/" + version;
    check(!orders.has(key), at + " 订单重复");
    orders.set(key, {
      id, stage, grade, calls: integer(calls), ms: integer(ms),
      input: integer(input), output: integer(output), cached: integer(cached),
    });
  }
  check(orders.size === ids.length * 2, "orders.csv 缺少配对订单");
  return orders;
}

function parseReviews(markdown: string) {
  const [header, divider, ...lines] = markdown.trimEnd().split(/\r?\n/);
  check(header === "| 题号 | 左右顺序 | 左评分 | 右评分 | 观察 |" && divider === "|---|---|---|---|---|", "reviews.md 表头不符");
  const scores = new Map<string, string>();
  const sides: string[] = [];
  for (const [index, line] of lines.entries()) {
    const at = "reviews.md 第 " + (index + 3) + " 行";
    const cells = line.split("|").map(cell => cell.trim());
    const [before, id, order, left, right, note, after] = cells;
    check(cells.length === 7 && before === "" && after === "" && id && ids.includes(id) && note, at + " 题目无效");
    check(!scores.has(id + "/1"), at + " 题目重复");
    check(order === "[1, 2]" || order === "[2, 1]", at + " 左右顺序无效");
    const valid = (s?: string): s is string => !!s && /^(?:-|[012]{5})$/.test(s);
    check(valid(left) && valid(right), at + " 评分无效");
    const first = order === "[1, 2]" ? 1 : 2;
    sides.push(id + ":" + first);
    scores.set(id + "/" + first, left);
    scores.set(id + "/" + (3 - first), right);
  }
  check(sides.length === ids.length, "reviews.md 缺少评审");
  check(hash(sides.sort().join(" ")) === leftDigest, "reviews.md 左右顺序与 Q08 揭盲记录不符");
  return scores;
}

export function creationBaseline(csv: string, markdown: string) {
  const orders = parseOrders(csv);
  const scores = parseReviews(markdown);

  function summarize(version: 1 | 2) {
    // Only this Q08 order is explicitly documented as missing a state.
    const knownIncomplete = version === 2 ? [{ id: "I04", reason: "Q08 信封只交付一个状态" }] : [];
    const rows = ids.map(id => {
      const key = id + "/" + version;
      const row = orders.get(key)!;
      const score = scores.get(key)!;
      const delivered = row.stage === "delivered";
      check(delivered === (score !== "-"), key + " 交付与 reviews.md 评分冲突");
      if (knownIncomplete.some(item => item.id === id)) {
        check(delivered && row.grade === "C", key + " 与 Q08 缺件记录冲突");
      }
      if (row.grade === "A") {
        check(!score.includes("0") && [...score].reduce((n, digit) => n + Number(digit), 0) >= 8, key + " 首轮 A 评分不足");
      }
      return row;
    });
    function sum(name: "calls" | "input" | "output" | "cached") {
      const total = rows.reduce((n, row) => n + row[name], 0);
      check(Number.isSafeInteger(total), "orders.csv 用量合计越界");
      return total;
    }
    const counts = (subset: typeof rows) => ({
      orders: subset.length,
      delivered: subset.filter(row => row.stage === "delivered").length,
      firstRoundA: subset.filter(row => row.grade === "A").map(row => row.id),
    });
    const total = counts(rows);
    const times = rows.map(row => row.ms).sort((a, b) => a - b);
    return {
      ...total,
      failed: {
        produce: rows.filter(row => row.stage === "produce").length,
        submit: rows.filter(row => row.stage === "submit").length,
      },
      knownIncomplete,
      completeUpperBound: total.delivered - knownIncomplete.length,
      calls: sum("calls"),
      tokens: { input: sum("input"), output: sum("output"), cached: sum("cached") },
      cost: null,
      p95Ms: times[Math.ceil(times.length * 0.95) - 1],
      groups: Object.fromEntries(groups.map(group => [group, counts(rows.filter(row => row.id.startsWith(group)))])),
    };
  }

  return { source: "quality-ux/Q08@6815d1a", pairs: ids.length, versions: { 1: summarize(1), 2: summarize(2) } };
}

async function readEvidence(name: "orders.csv" | "reviews.md") {
  const file = path.resolve(import.meta.dir, "../../../docs/development/quality-ux/evidence/q08", name);
  const stat = await lstat(file);
  check(stat.isFile() && stat.size <= 64 * 1024, name + " 文件类型或长度无效");
  return readFile(file, "utf8");
}

export async function creationReport(starterDirectory?: string) {
  let input = "orders.csv";
  try {
    const csv = await readEvidence("orders.csv");
    input = "reviews.md";
    const baseline = creationBaseline(csv, await readEvidence("reviews.md"));
    input = "manifest.json";
    const { m, file } = await official(starterDirectory);
    input = "media.zip";
    await file("media.zip");
    const { projects, cards, assets, files } = m.counts;
    const starter = { version: m.version, manifestVerified: true, mediaVerified: true, counts: { projects, cards, assets, files } };
    return { ...baseline, starter };
  } catch (error) {
    throw error instanceof EvidenceError ? error : new EvidenceError(input + " 读取或校验失败");
  }
}

if (import.meta.main) {
  try {
    console.log(JSON.stringify(await creationReport(), null, 2));
  } catch (error) {
    console.error(error instanceof EvidenceError ? error.message : "Q01 复核失败");
    process.exitCode = 1;
  }
}

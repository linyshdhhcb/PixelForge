import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { creationBaseline } from "./creation-baseline";

const root = path.resolve(import.meta.dir, "../../../docs/development/quality-ux/evidence/q08");
const csv = readFileSync(path.join(root, "orders.csv"), "utf8");
const reviews = readFileSync(path.join(root, "reviews.md"), "utf8");

test("Q08 retains all failures and distinguishes API delivery, known incomplete orders and first-round A", () => {
  const { source, pairs, versions } = creationBaseline(csv, reviews);
  expect(source).toBe("quality-ux/Q08@6815d1a");
  expect(pairs).toBe(40);
  expect(versions[1]).toMatchObject({
    orders: 40, delivered: 26, failed: { produce: 14, submit: 0 },
    completeUpperBound: 26, knownIncomplete: [], firstRoundA: ["T01", "T02"],
    calls: 383, p95Ms: 46367, cost: null, tokens: { input: 390050, output: 334688, cached: 2018816 },
  });
  expect(versions[2]).toMatchObject({
    orders: 40, delivered: 31, failed: { produce: 8, submit: 1 },
    completeUpperBound: 30, knownIncomplete: [{ id: "I04" }], firstRoundA: [],
    calls: 331, p95Ms: 48100, cost: null, tokens: { input: 356110, output: 277984, cached: 1615744 },
  });
  const byCategory = {
    1: { S: 2, P: 2, A: 2, T: 4, I: 2, V: 3, W: 2, F: 4, B: 3, C: 2 },
    2: { S: 3, P: 4, A: 2, T: 3, I: 3, V: 4, W: 2, F: 4, B: 3, C: 3 },
  };
  for (const version of [1, 2] as const) {
    for (const [id, delivered] of Object.entries(byCategory[version])) {
      expect(versions[version].groups[id]).toEqual({
        orders: 4, delivered, firstRoundA: version === 1 && id === "T" ? ["T01", "T02"] : [],
      });
    }
  }
});

test("Q08 joins by ID and revealed side, independent of file order and line endings", () => {
  const reverse = (text: string, headers: number) => {
    const lines = text.trimEnd().split(/\r?\n/);
    return [...lines.slice(0, headers), ...lines.slice(headers).reverse()].join("\r\n");
  };
  const expected = creationBaseline(csv, reviews);
  expect(JSON.stringify(creationBaseline(reverse(csv, 1), reviews))).toBe(JSON.stringify(expected));
  expect(JSON.stringify(creationBaseline(csv, reverse(reviews, 2)))).toBe(JSON.stringify(expected));
  // T01 is [2, 1]. Raising the left-hand score alone cannot upgrade version 2 to A.
  expect(creationBaseline(csv, reviews.replace("21111 | 22222", "22222 | 22222"))).toEqual(expected);
});

test("Q08 rejects missing, duplicate, misidentified and malformed orders", () => {
  const bad = (changed: string, message: string) => expect(() => creationBaseline(changed, reviews)).toThrow(message);
  bad(csv.replace("version,result", "result,version"), "表头");
  bad(csv.replace(/^P01,2,.*\r?\n/m, ""), "缺少配对订单");
  bad(csv.replace("P01,2,", "P01,1,"), "订单重复");
  bad(csv.replace("P01,2,", "X01,2,"), "题号或版本无效");
  bad(csv.replace("P01,2,", "P01,3,"), "题号或版本无效");
  bad(csv.replace("failed,produce", "delivered,produce"), "结果、阶段或等级冲突");
  bad(csv.replace(/^(B03,2,.*),C$/m, "$1,A"), "结果、阶段或等级冲突");
  bad(csv.replace(/^(I04,2,.*),C$/m, "$1,A"), "缺件记录冲突");
  for (const invalid of ["", "-1", "1.5", "1e3", "9007199254740992"]) {
    bad(csv.replace(",37025,", "," + invalid + ","), "用量或耗时无效");
  }
});

test("Q08 rejects missing reviews, switched sides, invalid scores and conflicts with recorded grades", () => {
  const bad = (changed: string, message: string) => expect(() => creationBaseline(csv, changed)).toThrow(message);
  bad(reviews.replace(/^\| P01 .*\r?\n/m, ""), "缺少评审");
  bad(reviews.replace("| P01 |", "| P02 |"), "题目重复");
  bad(reviews.replace("[2, 1]", "[2, 2]"), "左右顺序无效");
  // Both S01 attempts failed. Score checks alone cannot catch swapping their identities.
  bad(reviews.replace("S01 | [2, 1]", "S01 | [1, 2]"), "揭盲记录不符");
  bad(reviews.replace("21111 | 22222", "21111 | 22232"), "评分无效");
  bad(reviews.replace("21111 | 22222", "21111 | 22220"), "首轮 A 评分不足");
  bad(reviews.replace("21111 | 22222", "21111 | 11111"), "首轮 A 评分不足");
  bad(reviews.replace("21111 | 22222", "- | 22222"), "交付与 reviews.md 评分冲突");
  bad(reviews.replace("B03 | [2, 1] | -", "B03 | [2, 1] | 11111"), "交付与 reviews.md 评分冲突");
});

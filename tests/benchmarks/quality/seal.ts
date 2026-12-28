import { randomInt, createHash } from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync, lstatSync } from "node:fs";
import { open, openDigest, reserved } from "./suite";
import { PlanBrief } from "@/contracts/asset-plan";

// Keep the selected combinations outside git. This is a blind draw, not a third-party assessment.
const choices = [
  ["中空钥匙环连着三齿钥匙", "带镂空手柄的剪刀", "有通孔的船锚"],
  ["三枚同框异纹符文币", "三枚同底不同徽记的奖牌", "三本同封面异色法典"],
  ["长耳兔向右跳跃循环，耳朵遮住背包再露出", "猫向右跑动循环，尾巴扫过后腿", "小熊向右走路循环，手臂挡住挎包再露出"],
  ["沙地包围草岛，含一格窄道", "碎石地包围苔藓岛，含一格窄道", "雪地包围冰面孤岛，含一格窄道"],
  ["小型信封图标已读与未读两态", "小型眼睛按钮睁闭两态", "小型挂锁按钮开关两态"],
  ["两端固定的拱形水桶提手", "带镂空把手的茶壶", "带通孔的卷线轴"],
  ["细长矛尖和侧缨", "薄弯刀配环形护手", "薄刃短匕配菱形柄头"],
  ["前后交错的竹枝与细叶", "前后错开的仙人掌侧芽和花", "枝叶前后交叠的橘树"],
  ["前门后窗的邮局", "后墙有小门的风车磨坊", "带后院雨棚的铁匠铺"],
  ["左肩单甲的卫兵", "右手持灯的探险家", "左手持书的学者"],
];
const root = "artifacts/qa/quality-v1";
const path = root + "/holdout.json";
if (import.meta.main) {
  const action = process.argv[2];
  if (action !== "draw" && action !== "verify") throw Error("Expected draw or verify");
  for (const dir of ["artifacts","artifacts/qa",root]) {
    if (action === "draw") mkdirSync(dir,{recursive:true});
    if (!lstatSync(dir).isDirectory()) throw Error("Invalid directory");
  }
  if (action === "draw") {
    const held = reserved.map((id,i) => {
      const ref = open[i*3]!;
      const required = choices[i]![randomInt(3)]!;
      const brief = PlanBrief.parse({...ref.brief, prompt: ref.brief.prompt.replace(ref.required, required)});
      return { ...ref, id, required, brief };
    });
    writeFileSync(path, JSON.stringify({openDigest,held}), {flag:"wx",mode:0o600});
  }
  if (!lstatSync(path).isFile() || lstatSync(path).size > 65536) throw Error("Invalid draw");
  console.log(createHash("sha256").update(readFileSync(path)).digest("hex"));
}

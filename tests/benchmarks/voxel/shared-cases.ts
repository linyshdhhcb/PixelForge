import { createHash } from "node:crypto";

// Freeze the full text, the delivery settings and the scoring rule before generating.
// The first subject of each group is unchanged from the original five-subject pilot.
export const groups = ["prop", "weapon", "plant", "building", "character"] as const;
export const cases = {
  prop1: "A single wooden treasure chest with dark metal bands and a gold latch, closed, static game prop.",
  prop2: "A single round green glass potion bottle with a narrow neck and a warm cork stopper, static game prop.",
  prop3: "A single brass camping lantern with an amber light chamber and a raised carrying handle, static game prop.",
  prop4: "A single wooden bucket with two iron hoops and an open top, static game prop.",
  weapon1: "A single upright steel sword with a blue gem in its gold crossguard and a dark grip, static game weapon.",
  weapon2: "A single upright battle axe with a curved steel blade on one side, a brown wood shaft and a leather grip, static game weapon.",
  weapon3: "A single standing war hammer with a wide iron head, brass end caps and a long dark handle, static game weapon.",
  weapon4: "A single upright magic staff with a violet crystal, a gold collar and a slender wooden shaft, static game weapon.",
  plant1: "A single small leafy tree with a brown trunk and rounded green crown, static game plant.",
  plant2: "A single pine tree with three tiers of dark green branches, a pointed crown and an exposed brown trunk, static game plant.",
  plant3: "A single green desert cactus with two upturned arms at different heights and a pink flower, static game plant.",
  plant4: "A single mushroom with a domed red cap, cream spots and a stout pale stem, static game plant.",
  building1: "A single small timber cottage with a red pitched roof, a front door and a chimney, static game building.",
  building2: "A single coastal lighthouse with a tapered white tower, a red stripe and a yellow lantern room, static game building.",
  building3: "A single stone guard tower with crenellated battlements, a narrow slit window and an arched wooden door, static game building.",
  building4: "A single timber shop with a teal pitched roof, a striped red and cream awning and a front display window, static game building.",
  character1: "A single standing knight wearing blue armor and a gold belt, no weapon, static game character.",
  character2: "A single standing wizard with a pointed violet hat, a white beard and a long purple robe, static game character.",
  character3: "A single standing orange robot with a dark face panel, two bright cyan eyes and metal jointed arms, static game character.",
  character4: "A single standing forest ranger with a green hood, brown boots and a leather satchel on one hip, static game character.",
} as const;
export type Name = keyof typeof cases;
// Scoring cues only. The model sees the original prompts, never these annotations.
export const cues: Record<Name, [string, string, string, string]> = {
  prop1: ["木色、深铁、金", "闭合木箱", "深色箍带", "金锁扣"],
  prop2: ["绿色玻璃、暖木", "圆瓶腹", "细颈", "木塞"],
  prop3: ["黄铜、琥珀", "黄铜灯架", "琥珀灯室", "上拱提手"],
  prop4: ["木色、铁灰", "木桶身", "两道铁箍", "敞开桶口"],
  weapon1: ["钢灰、蓝、金、深色", "直立钢剑身", "镶蓝宝石金护手", "深色剑柄"],
  weapon2: ["钢灰、木棕、皮革", "单侧弧刃", "木杆", "皮革握把"],
  weapon3: ["铁灰、黄铜、深色", "宽铁锤头", "黄铜端盖", "长柄"],
  weapon4: ["紫、金、木色", "紫水晶", "金箍", "细长木杖"],
  plant1: ["棕、绿", "棕树干", "圆形树冠", "绿色叶簇"],
  plant2: ["深绿、棕", "三层枝叶", "尖顶", "外露树干"],
  plant3: ["绿、粉", "两根上弯侧枝", "高低错落", "粉花"],
  plant4: ["红、乳白", "穹形红盖", "浅色斑点", "粗壮浅色菌柄"],
  building1: ["木色、红", "红斜顶", "前门", "烟囱"],
  building2: ["白、红、黄", "收窄白塔身", "红条纹", "黄灯室"],
  building3: ["石色、木色", "城垛", "窄窗", "拱形木门"],
  building4: ["木色、蓝绿、红、乳白", "蓝绿斜顶", "红白条纹雨棚", "正面橱窗"],
  character1: ["蓝、金", "站姿", "蓝铠甲", "金腰带，未持武器"],
  character2: ["紫、白", "紫尖帽", "白胡须", "紫长袍"],
  character3: ["橙、深色、青、金属灰", "深色面板", "双青眼", "关节金属臂"],
  character4: ["绿、棕、皮革", "绿兜帽", "棕靴", "单侧皮包"],
};
export const names = Object.keys(cases) as Name[];
export const settings = (id:Name) => /^(building|character)[234]$/.test(id)
  ? {grid:48,cellPx:128} : {grid:32,cellPx:64};
export const rubric = [
  "Use the last attempt, including any failed repair. At most one directed repair per case.",
  "Require a verified ZIP, a successful job, VOX round-trip and complete 4+8 previews.",
  "At game size, recognize the subject and the requested features, materials and colors.",
  "Across angles require coherent silhouettes and material detail, no severe occlusion, clipping or fragmentation.",
  "Two independent reviews on the exact attempt. Resolve every disagreement. Require 16/20 and 3/4 in each group.",
];
export const manifest = { cases, cues, settings:Object.fromEntries(names.map(id => [id,settings(id)])), rubric };
export const digest = (data:string|Buffer) => createHash("sha256").update(data).digest("hex");
export const suiteDigest = digest(JSON.stringify(manifest));
export function suitePath(suite:string) {
  if (!/^quality-v[1-9]\d{0,3}$/.test(suite)) throw Error("Expected a suite name like quality-v1");
  return "artifacts/qa/voxel/" + suite;
}

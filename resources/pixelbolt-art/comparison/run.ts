// One invocation generates one arm of one case, using the same engines as the Worker.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { AssetSpec } from "@/contracts/asset-plan";
import { lockedEngine, routeEngine } from "@/server/generation/engines/registry";
import { DomainFailure } from "@/server/errors";
import { environmentProvider } from "@/server/runtime-settings";
import { drawingReference, selectedReferencePack } from "@/agent/pixelbolt-references";
import { curatedReferencePack } from "@/agent/reference-edition";

const cases = {
  compass: { name: "黄铜罗盘", profile: "prop", production: "equipment", form: "still", description: "透明背景的背包道具，一枚打开的黄铜怀表式罗盘，斜俯视。掀起的上盖、象牙白表盘、双色磁针清晰可辨，无文字。" },
  mushroom: { name: "红帽蘑菇簇", profile: "environment", form: "still", description: "透明背景的林地摆件。一大一小两朵朱红菌盖，奶白斑点和粗短菌柄，底部几撮青苔。低角度侧看，整体轮廓紧凑。" },
  potion: { name: "蓝焰药水", profile: "ui", production: "icon", form: "still", description: "透明背景的物品栏图标。一只细颈圆肚玻璃瓶，软木塞系红绳，瓶中青蓝药水，玻璃左侧有窄高光。无文字、无图标外框。" },
  robot: { name: "维修机器人头像", profile: "character", production: "portrait", form: "still", variant: { expression: "neutral" }, description: "透明背景，三分之四视角的小型维修机器人头肩像。铁灰方头，一侧有铜色圆耳，琥珀色护目镜，脖子露出一节波纹管。" },
  kiosk: { name: "蓝篷水果摊", profile: "environment", production: "building", form: "still", description: "独立街景摆件，三分之四俯视的小木摊。蓝白条纹布篷下放着两筐橙子，能看清篷顶、柜台和支脚，背景透明。" },
  pendulum: { name: "钟摆往复", profile: "prop", form: "clip", variant: { action: "sway" }, description: "透明背景，正面小木挂钟。钟壳和表盘固定，黄铜摆锤绕固定悬点在壳内左右往复，四帧平滑循环。" },
  slime: { name: "史莱姆弹跳", profile: "character", production: "creature", form: "clip", variant: { action: "bounce", direction: "S" }, description: "透明背景，正面青绿史莱姆原地弹跳。四帧分别表现蹲扁蓄力、拉长离地、圆鼓腾空、落地压扁；双眼随身体起落，原地循环。" },
  banner: { name: "燕尾旗飘动", profile: "environment", form: "clip", variant: { action: "flutter" }, description: "透明背景，侧视短木旗杆，赭红燕尾旗向右伸出。杆和系点不动，波纹沿布面向末端传递，分叉旗尾随风起伏。四帧循环。" },
  owl: { name: "猫头鹰眨眼", profile: "character", production: "creature", form: "clip", variant: { action: "blink", direction: "S" }, description: "正面褐色小猫头鹰站在短枝上，透明背景。保持身体与爪子稳定，眼睛从睁开到半闭、闭合、再睁开。四帧循环。" },
  ember: { name: "火盆燃烧", profile: "environment", production: "furniture", form: "clip", variant: { action: "burn" }, description: "透明背景的黑铁火盆，三分之四侧视。盆身和脚架静止，橙黄火舌从一侧窜起又缩回，另一侧接续，四帧循环燃烧。" },
  windmill: { name: "旋转风车", profile: "environment", production: "building", form: "clip", description: "32×32 透明背景，一座乡间木风车，三分之四视角。四片帆叶绕着固定的轴持续转动，塔身和屋顶保持静止，做成四帧循环。", variant: { action: "spin" } },
  lantern: { name: "黄铜风灯", profile: "prop", form: "still", description: "背包图标，三分之四视角。拱形空心提手，旧黄铜灯架，透过玻璃看到暖色灯芯。" },
  shrine: { name: "林中石龛", profile: "environment", form: "still", production: "building", description: "独立小石龛，风化石板屋顶，凹入的暗色祭台，只有左侧长着苔藓。三分之四视角，透明背景。" },
  bird: { name: "蓝山雀拍翅", profile: "character", production: "creature", form: "clip", description: "侧视小山雀站在地上拍翅，黄色腹部和蓝色羽翼，双脚始终着地，四帧循环。", variant: { action: "flap", direction: "east" } },
  ripple: { name: "一圈水波", profile: "environment", production: "water-loop", form: "clip", description: "从上方略斜看池面，一圈细小的浅青色水纹向外扩散并淡去，水面主体深蓝，四帧循环。" },
} satisfies Record<string, Pick<AssetSpec, "name" | "profile" | "form" | "description" | "production"> & {
  variant?: Partial<AssetSpec["variant"]>;
}>;
const [which, arm, directory, option] = process.argv.slice(2);
if (!which || !Object.hasOwn(cases, which) || !directory || !["true", "false", "curated"].includes(arm ?? "") ||
    (option !== undefined && option !== "--check")) {
  throw new Error("Usage: bun run.ts " + Object.keys(cases).join("|") + " true|false|curated OUTPUT_DIRECTORY [--check]");
}
const provider = environmentProvider("chat");
if (!provider?.modelId) throw new Error("Configure the DeepSeek Chat provider in the project environment");
process.env.PIXELFORGE_DEEPSEEK_ART_REFERENCES = arm === "false" ? "false" : "true";
const current = selectedReferencePack();
if (arm !== "false" && !current) throw new Error("The enabled arm requires a DeepSeek Chat provider");
const pack = arm === "curated" ? curatedReferencePack : current;
const asset = cases[which as keyof typeof cases];
const spec: AssetSpec = { ...asset, key: which, size: 32, palette: { policy: "guided", colors: [] },
  ...(asset.form === "clip" && { frameCount: 4, animation: { playback: "loop" } }),
  variant: { key: "default", label: asset.name, ...("variant" in asset ? asset.variant : {}) } };
const engine = lockedEngine(routeEngine(spec)!, spec)!;
const output = path.resolve(directory, which + "-" + arm);
const reference = drawingReference(spec, pack);
const record = { model: provider.modelId, engine: engine.version, references: Boolean(pack), example: reference?.example,
  edition: pack, initialLibrarySources: reference?.librarySources, spec };
if (option === "--check") {
  console.log(JSON.stringify(record));
  process.exit(0);
}
await mkdir(output, { recursive: false });
const started = Date.now();
let stage: "prepare" | "render" | "save" = "prepare";
try {
  const signal = AbortSignal.timeout(150_000);
  const recipe = await engine.prepare(spec, { dataDir: output, locale: "zh-CN", signal, dependencies: [], artReference: reference });
  stage = "render";
  const graphic = await engine.generate(recipe, spec, { workDir: output, signal, dependencies: [], readDependency: async () => { throw new Error("No dependencies"); } });
  stage = "save";
  await writeFile(path.join(output, "asset.png"), graphic.png);
  await writeFile(path.join(output, "recipe.json"), JSON.stringify(recipe, null, 2));
  await writeFile(path.join(output, "result.json"), JSON.stringify({ ...record, elapsedMs: Date.now() - started, preview: graphic.preview }, null, 2));
  console.log(which, arm, "rendered", Date.now() - started);
} catch (error) {
  const reason = error instanceof DomainFailure ? error.messages?.en ?? error.message : error instanceof Error ? error.message : "Generation failed";
  const code = error instanceof DomainFailure ? error.code : undefined;
  const { issues, failureKind, submissionAttempts, providerStatus } = error instanceof DomainFailure ? error.details ?? {} : {};
  await writeFile(path.join(output, "result.json"), JSON.stringify({ ...record, elapsedMs: Date.now() - started, stage, error: reason, code, failureKind, submissionAttempts, providerStatus, issues }, null, 2));
  console.error(which, arm, reason);
  process.exitCode = 1;
}

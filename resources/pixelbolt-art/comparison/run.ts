// One invocation generates one arm of one case, using the same engines as the Worker.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { AssetSpec } from "@/contracts/asset-plan";
import { lockedEngine, routeEngine } from "@/server/generation/engines/registry";
import { DomainFailure } from "@/server/errors";
import { environmentProvider } from "@/server/runtime-settings";
import { drawingReference, selectedReferencePack } from "@/agent/pixelbolt-references";

const cases = {
  lantern: { name: "黄铜风灯", profile: "prop", form: "still", description: "背包图标，三分之四视角。拱形空心提手，旧黄铜灯架，透过玻璃看到暖色灯芯。" },
  shrine: { name: "林中石龛", profile: "environment", form: "still", production: "building", description: "独立小石龛，风化石板屋顶，凹入的暗色祭台，只有左侧长着苔藓。三分之四视角，透明背景。" },
  bird: { name: "蓝山雀拍翅", profile: "character", production: "creature", form: "clip", description: "侧视小山雀站在地上拍翅，黄色腹部和蓝色羽翼，双脚始终着地，四帧循环。", variant: { action: "flap", direction: "east" } },
  ripple: { name: "一圈水波", profile: "environment", production: "water-loop", form: "clip", description: "从上方略斜看池面，一圈细小的浅青色水纹向外扩散并淡去，水面主体深蓝，四帧循环。" },
} satisfies Record<string, Partial<AssetSpec>>;
const [which, arm, directory] = process.argv.slice(2);
if (!which || !Object.hasOwn(cases, which) || !directory || !["true", "false"].includes(arm ?? "")) {
  throw new Error("Usage: bun run.ts lantern|shrine|bird|ripple true|false OUTPUT_DIRECTORY");
}
const provider = environmentProvider("chat");
if (!provider?.modelId) throw new Error("Configure the DeepSeek Chat provider in the project environment");
process.env.PIXELFORGE_DEEPSEEK_ART_REFERENCES = arm;
const pack = selectedReferencePack();
if (arm === "true" && !pack) throw new Error("The enabled arm requires a DeepSeek Chat provider");
const asset = cases[which as keyof typeof cases];
const spec: AssetSpec = { ...asset, key: which, size: 32, palette: { policy: "guided", colors: [] },
  ...(asset.form === "clip" && { frameCount: 4, animation: { playback: "loop" } }),
  variant: { key: "default", label: asset.name, ...("variant" in asset ? asset.variant : {}) } };
const engine = lockedEngine(routeEngine(spec)!, spec)!;
const output = path.resolve(directory, which + "-" + arm);
await mkdir(output, { recursive: false });
const started = Date.now();
const reference = drawingReference(spec, pack);
const record = { model: provider.modelId, engine: engine.version, references: arm === "true", example: reference?.example, spec };
try {
  const signal = AbortSignal.timeout(150_000);
  const recipe = await engine.prepare(spec, { dataDir: output, locale: "zh-CN", signal, dependencies: [], artReference: reference });
  const graphic = await engine.generate(recipe, spec, { workDir: output, signal, dependencies: [], readDependency: async () => { throw new Error("No dependencies"); } });
  await writeFile(path.join(output, "asset.png"), graphic.png);
  await writeFile(path.join(output, "recipe.json"), JSON.stringify(recipe, null, 2));
  await writeFile(path.join(output, "result.json"), JSON.stringify({ ...record, elapsedMs: Date.now() - started, preview: graphic.preview }, null, 2));
  console.log(which, arm, "rendered", Date.now() - started);
} catch (error) {
  const reason = error instanceof DomainFailure ? error.messages?.en ?? error.message : error instanceof Error ? error.message : "Generation failed";
  const code = error instanceof DomainFailure ? error.code : undefined;
  const issues = error instanceof DomainFailure ? error.details?.issues : undefined;
  await writeFile(path.join(output, "result.json"), JSON.stringify({ ...record, elapsedMs: Date.now() - started, error: reason, code, issues }, null, 2));
  console.error(which, arm, reason);
  process.exitCode = 1;
}

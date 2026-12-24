import { fileURLToPath } from "node:url";
import { loadMotionPack } from "./motion-pack";
import { xiantianMotion } from "./xiantian-motion";

const root = new URL("../", import.meta.url);
const project = Bun.argv[2] ? await loadMotionPack(Bun.argv[2]) : { ...await xiantianMotion(), directions: 4 };
const map = await Bun.file(new URL("demos/yimu-xiantian/assets/map.png", root)).bytes();
const data = { ...project, map: "data:image/png;base64," + Buffer.from(map).toString("base64") };
const bundle = await Bun.build({
  entrypoints: [fileURLToPath(new URL("tools/motion-preview/player.ts", root))],
  target: "browser", format: "iife", minify: true,
});
if (!bundle.success) throw new AggregateError(bundle.logs);
const html = await Bun.file(new URL("tools/motion-preview/template.html", root)).text();
const output = "artifacts/qa/motion-preview.html";
const player = await bundle.outputs[0]!.text();
await Bun.write(output, html.replace("/* DATA */", () => JSON.stringify(data).replaceAll("<", "\\u003c"))
  .replace("/* PLAYER */", () => player));
console.log(output);

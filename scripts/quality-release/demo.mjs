// Build the allowlisted, offline starter gallery separately from private authoring comparisons.
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import sharp from "sharp";
import { verify } from "@/server/starter/codec";
import { hash, official } from "@/server/starter/official";
const qa = path.resolve("artifacts/qa/asset-quality");
const local = path.join(qa, "12/demo");
const media = path.resolve("docs/release/media");
for (const dest of [local, media]) fs.mkdirSync(dest, { recursive: true });
const src = (name) => fs.readFileSync(path.join(qa, "11", name));
const manifest = JSON.parse(src("desktop.json"));
const { file } = await official();
assert.equal(hash(await file("godot.zip")), manifest["godot.zip"]);
const gif = src("desktop-chime.gif"),
  pack = src("desktop-recipe.zip");
assert.equal(hash(gif), manifest["chime.gif"]);
assert.equal(hash(pack), manifest["recipe.zip"]);
const r = verify(pack),
  frames = r.manifest.items.at(-1).frames,
  sheet = r.items.at(-1).png;
const decoded = sharp(gif, { animated: true });
const { pages, width, pageHeight, loop, delay } = await decoded.metadata();
assert.deepEqual([pages, width, pageHeight, loop], [48, 64, 64, 0]);
const output = await decoded.ensureAlpha().raw().toBuffer();
const source = await sharp(sheet).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
assert.equal(frames.length, pages);
let pixels = 0,
  drift = 0;
for (const [
  i,
  {
    rect: [x, y, w, h],
    durationMs,
  },
] of frames.entries()) {
  assert.deepEqual([x, y, w, h], [64 * (i % 8), 64 * Math.floor(i / 8), 64, 64]);
  drift = Math.max(drift, Math.abs(durationMs - delay[i]));
  for (let a = 0; a < 4096; a++) {
    const p = 4 * ((y + (a >> 6)) * 512 + x + (a % 64)),
      q = 4 * (i * 4096 + a);
    if (
      source.data[p + 3] !== output[q + 3] ||
      (output[q + 3] && source.data.readUInt32LE(p) !== output.readUInt32LE(q))
    )
      pixels++;
  }
}
const sum = (a) => a.reduce((a, b) => a + b, 0);
const timing = frames.map((f) => f.durationMs);
assert.equal(pixels, 0);
assert.equal(sum(timing), 2400);
assert.equal(sum(delay), 2400);
assert(drift <= 10);
for (const f of [
  "desktop-entry.png",
  "desktop-scene.png",
  "desktop-recipe.png",
  "mobile-scene.png",
  "desktop-english.png",
  "desktop-chime.gif",
  "desktop-recipe.zip",
])
  fs.writeFileSync(path.join(media, f), src(f));
fs.writeFileSync(path.join(media, "source.png"), sheet);
fs.writeFileSync(path.join(media, "clock.js"), "const durations = " + JSON.stringify(timing) + ";\n");
fs.copyFileSync(path.join(qa, "10/desktop-proof/proof3/.proof/casting.png"), path.join(media, "godot.png"));
const report = { pages, pixels, drift, totalMs: sum(delay), gif: hash(gif), sheet: hash(sheet), recipe: hash(pack) };
console.log(report);
fs.writeFileSync(path.join(qa, "12/delivery.json"), JSON.stringify(report, null, 2));
const rows = [];
for (const mode of ["builtin", "local"]) {
  const dir = path.join(qa, "12/release-agent-" + mode);
  const p = JSON.parse(fs.readFileSync(path.join(dir, "proof.json")));
  assert(p.jobs.every((j) => j.state === "succeeded"));
  const images = [];
  for (const tag of ["original", "modified"]) {
    const file = mode + "-" + tag + ".png";
    const b = fs.readFileSync(path.join(dir, tag + ".png"));
    assert.equal(hash(b), p[tag].sha);
    fs.writeFileSync(path.join(local, file), b);
    const { data, info } = await sharp(b).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    assert.deepEqual([info.width, info.height], [32, 32]);
    images.push(data);
  }
  let delta = 0;
  for (let i = 0; i < 4096; i += 4) if (images[0].readUInt32LE(i) !== images[1].readUInt32LE(i)) delta++;
  assert(delta > 0);
  rows.push(`<section><h2>${mode === "builtin" ? "Pi · deepseek-flash" : "Codex · ACP"}</h2>
 <p>Pixelbolt · 32 × 32 · ${p.sessions} 次会话 · 任务累计 ${sum(p.jobs.map((j) => j.ms)) / 1000} 秒 · ${delta} 像素变化</p><div>${["original", "modified"].map((tag, i) => `<a download href="${mode}-${tag}.png"><img src="${mode}-${tag}.png" alt="${tag}">${i ? "修订下载" : "原稿下载"}</a>`).join("")}</div></section>`);
}
fs.writeFileSync(
  path.join(local, "index.html"),
  `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>PixelForge · 局部修改验收</title>
<style>body{font:16px/1.65 system-ui;margin:5vh auto;padding:0 4vw;max-width:850px;color:#e6ecff;background:#111624}section{border-top:1px solid #46546e;margin-top:1.5rem}div{display:flex;gap:1rem}a{color:#70f1db;text-align:center}img{display:block;width:min(35vw,256px);image-rendering:pixelated;background:#1f293c;border-radius:14px}</style>
<h1>青釉水壶 · 局部修改验收</h1>2026-12-18 · 本地留档 · 仅供内部比较。两条路线使用同一份需求和修改指令。<p>短颈圆腹青釉旅行水壶，深棕软木塞、浅色高光与金色肩箍。只将瓶塞改成红色，保留壶身、高光、外轮廓与布局。</p>${rows.join("")}<p>耗时来自最终三项任务，排除前期失败轮次和人工等待。金额未知，未做独立盲评。点击图片下载原尺寸 PNG。</p></html>`,
);

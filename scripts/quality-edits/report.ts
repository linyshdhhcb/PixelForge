import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { sha, ensure } from "../quality-bench/base";

const dir = path.resolve("artifacts/qa/asset-quality/05");
const sections = [];
for (const kind of ["A1", "S2"]) {
  const motion = kind === "A1";
  const format = motion ? "gif" : "png";
  const original = path.resolve(dir, motion ? "../03/motion-v1" : "../02/still-v5");
  const labels = motion ? ["原稿", "改色", "加大摆幅", "推迟发光"] : ["原稿", "边缘缺口"];
  const columns = [];
  for (const route of ["aseprite", "pixelbolt"]) {
    const folder = path.join(dir, kind, route);
    const data = JSON.parse(readFileSync(path.join(folder, "verified.json"), "utf8"));
    const cards = labels.map((label, i) => {
      const file = i
        ? path.join(folder, "v" + (i + 1) + "." + format)
        : path.join(original, kind + "-" + route, "main." + format);
      const bytes = readFileSync(file);
      const entry = data.rows[i - 1];
      if (i) ensure(sha(bytes) === entry.hashes[format], "download_mismatch");
      const info = motion
        ? (i ? entry.range : data.originalSpan) +
          "° · " +
          (entry?.verified.durationMs ?? data.rows[0].verified.durationMs) +
          " ms"
        : i
          ? "改动 " + entry.verified.changed + " px"
          : "64 × 64";
      return `<figure><figcaption>V${i + 1} · ${label}</figcaption><img width="256" height="256" src="data:image/${format};base64,${bytes.toString("base64")}" alt="${route} ${label}"><small>${info}</small><a download="${kind}-${route}-v${i + 1}.${format}" href="data:image/${format};base64,${bytes.toString("base64")}">下载 ${format.toUpperCase()}</a></figure>`;
    });
    columns.push(
      `<section><h3>${route === "pixelbolt" ? "Pixelbolt" : "Aseprite"}</h3><div>${cards.join("")}</div></section>`,
    );
  }
  sections.push(`<h2>${motion ? "萤火风铃" : "苔藓树脂盾"}</h2>` + columns.join(""));
}
const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>PixelForge · 05 修订对照</title><style>body{margin:4vw auto;padding:0 4vw;max-width:1180px;background:#101423;color:#edf2ff;font:16px/1.6 system-ui}h2{margin-top:3rem;border-top:1px solid #34465d;padding-top:1em}section div{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(225px,100%),1fr));gap:15px}figure{margin:0;background:#1b253a;border-radius:16px;padding:16px}img{display:block;image-rendering:pixelated;width:min(100%,256px);height:auto;margin:16px auto}a{color:#7df8de;float:right}p,small{color:#bdcde8}h3{color:#baf587}</style><main><h1>PixelForge · 修订对照</h1><p>V1 是原稿，其余为连续修改后的候选。动图按下载文件自带的延时循环播放。角度是关键姿势的摆动总范围。</p>${sections.join("")}</main></html>`;
writeFileSync(path.join(dir, "comparison.html"), html);
console.log(sha(Buffer.from(html)));

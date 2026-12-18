import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { directory, ensure, save, units } from "../quality-bench/base";
import { replay } from "../quality-bench/report";
import type { Ballot } from "../quality-bench/scoring";

type Row = {
  key: string;
  old: number;
  candidate: number;
  before: Ballot[];
  after: Ballot[];
  material: number;
  silhouette: number;
  result: string;
  usable: boolean;
};
const escapeHtml = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const delta = (n: number) => (n > 0 ? "+" : "") + n.toString();
const state = (r: string) => (r === "win" ? "胜" : r === "loss" ? "负" : "平");
export function comparison(dir: string, rows: Row[], passes: boolean) {
  const name = path.basename(dir);
  const items = units.filter((u) => u.item.playback === "still");
  ensure(rows.length === items.length && rows.every((r, i) => r.key === items[i]!.key), "missing_pair");
  const base = directory("base-v1");
  const runs = [base, dir].map((folder) => replay(folder, items));
  const stats = ["pixelbolt", "aseprite"].map((route) => {
    const ix = items.map((u, i) => (u.route === route ? i : -1)).filter((i) => i >= 0);
    const count = (result: string) => ix.filter((i) => rows[i]!.result === result).length;
    const usable = ix.filter((i) => rows[i]!.usable).length;
    const [baseline, candidate] = runs.map((entries) => {
      const results = ix.map((i) => entries[i]!.result!);
      const sum = (f: (res: (typeof results)[number]) => number) => results.reduce((n, e) => n + f(e), 0);
      return {
        technical: sum((e) => Number(e.technical)),
        calls: sum((e) => e.generation.total),
        reviews: sum((e) => e.generation.reviews),
        corrections: sum((e) => e.generation.correctionPrompts),
        patches: sum((e) => e.generation.adoptedPatches),
        elapsedMs: sum((e) => e.elapsedMs ?? 0),
      };
    });
    return {
      route,
      wins: count("win"),
      ties: count("tie"),
      losses: count("loss"),
      usable,
      callsPerUsable: usable ? candidate!.calls / usable : null,
      baseline: baseline!,
      candidate: candidate!,
    };
  });
  save(path.join(dir, "route-stats.json"), stats);
  function side(i: number, folder: string, version: string, score: number, votes: Ballot[]) {
    const { key, item } = items[i]!;
    const png = readFileSync(path.join(folder, key, "main.png")).toString("base64");
    const img = (factor: number) =>
      `<img src="data:image/png;base64,${png}" width="${item.size * factor}" alt="${key} ${version} ${factor} 倍">`;
    return `<article><h3>${version}　${score} / 10</h3><div class="art">${img(1)}${img(4)}</div><details><summary>查看 ${votes.length} 份独立评审</summary>
    ${votes.map((b, k) => `<p><b>评审 ${k + 1}　${b.scores.join(" · ")}${b.disqualified ? "　失格" : ""}</b><br>${escapeHtml(b.recognition)}<br>${escapeHtml(b.reason)}</p>`).join("")}</details></article>`;
  }
  writeFileSync(
    path.join(dir, "comparison.html"),
    `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <title>PixelForge · 双引擎静态画质对照</title><style>
 *{box-sizing:border-box}body{background:#101626;color:#f1f5ff;max-width:1020px;margin:auto;padding:24px 16px 60px;font:16px/1.65 system-ui,sans-serif}
 h1{font-size:clamp(24px,5vw,34px);margin:6px 0}h2,h3,p{margin:.6em 0}h2{font-size:21px}h3{font-size:16px}
 p{color:#c0cce1}b,summary,.win{color:#74f3d8}.loss{color:#ffac90}summary{cursor:pointer;padding:10px 0}
 section{border-top:1px solid #43506b;margin-top:2em;padding-top:1em}.pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(340px,100%),1fr));gap:14px}
 article{background:#1a2338;border-radius:12px;padding:6px 16px;min-width:0}.art{display:flex;align-items:center;justify-content:space-evenly;background:#232939;min-height:164px;gap:8px;flex-wrap:wrap;padding:6px 0}img{image-rendering:pixelated;max-width:100%;height:auto}
 </style><main><b>PIXELFORGE　/　02　/　${escapeHtml(name)}</b><h1>静态画质对照 · ${passes ? "达到盲评门槛" : "未达到盲评门槛"}</h1>
 ${stats.map((s) => `<div>${s.route}　${s.wins} 胜 ${s.ties} 平 ${s.losses} 负　·　可用 ${s.usable}/4　·　技术通过 ${s.candidate.technical}/4　·　生成及修订 ${s.candidate.calls} 次</div>`).join("")}
 <p>两侧均为同一规格的实际下载原件，按原尺寸和 4 倍最近邻显示。每张满分 10 分，按轮廓、材质、受光、边缘、需求匹配依次计分。匿名识别后再看需求，评审偏好相反时由第三位复评，分数取中位数。</p>
 ${rows
   .map(
     (
       r,
       i,
     ) => `<section><h2>${r.key}　<span class="${r.result}">${state(r.result)}</span>　${r.usable ? "可用" : "待改进"}</h2>
 <p>${escapeHtml(items[i]!.item.prompt)}</p>轮廓 ${delta(r.silhouette)}　材质 ${delta(r.material)}　总分 ${delta(r.candidate - r.old)}
 <div class="pair">${side(i, base, "基线", r.old, r.before)}${side(i, dir, "候选", r.candidate, r.after)}</div></section>`,
   )
   .join("")}</main></html>`,
  );
}

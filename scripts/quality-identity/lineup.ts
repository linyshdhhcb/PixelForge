import { readFileSync } from "node:fs";
import path from "node:path";
import { load, ensure, sha } from "../quality-bench/base";
import type { Media } from "../quality-bench/media";

const root = path.resolve("artifacts/qa/asset-quality/07/main-2");
const rows = load<(Media & { direction: string; action: string; costume?: string })[]>(
  path.join(root, "approved.json"),
);
const names: Record<string, string> = { S: "南", E: "东", N: "北", W: "西", idle: "待机", walk: "行走", cast: "施法" };
const clips = rows.map((m) => {
  const data = readFileSync(path.join(root, "set", m.png));
  ensure(sha(data) === m.files[m.png]!.sha256, "changed");
  const gif=readFileSync(path.join(root,"set",m.stage+".gif"));
  ensure(sha(gif)===m.files[m.stage+".gif"]!.sha256,"changed_gif");
  return {
    bytes:gif.toString("base64"),
    a: m.action,
    v: m.direction,
    label: names[m.direction] + (m.costume ? " · 白袍" : ""),
    src: data.toString("base64"),
    steps: m.frames.map((f) => [...f.rect, f.durationMs]),
    gif: m.stage + ".gif",
  };
});
ensure(clips.length === 13, "count");
const body = ["idle", "walk", "cast"]
  .map(
    (key) =>
      "<section><h2>" +
      names[key] +
      '</h2><div class="strip">' +
      clips
        .map((c, i) =>
          c.a !== key
            ? ""
            : '<a download="' + c.gif + '" href="data:image/gif;base64,' +
              c.bytes +
              '" title="下载 GIF"><canvas width="64" height="64" id="f' +
              i +
              '"></canvas><span>' +
              c.label +
              "</span></a>",
        )
        .join("") +
      "</div></section>",
  )
  .join("");
await Bun.write(
  path.join(root, "lineup.html"),
  `<!doctype html><html lang="zh-CN"><meta charset=utf-8><meta name=viewport content="width=device-width, initial-scale=1"><title>潮坊信使 · 角色对照</title>
<style>*{box-sizing:border-box}body{background:#0d1424;color:#e9f2ff;margin:20px auto;padding:0 18px;max-width:1150px;font:16px/1.5 system-ui}header,.strip{display:flex;align-items:center;gap:10px;flex-wrap:wrap}header{justify-content:space-between}h1{font-size:25px;margin:0}h2{font-size:17px;color:#7aeadf;margin:16px 0 6px}p{font-size:14px;color:#aabbd1;margin:4px 0 10px}a,button{border:1px solid #35485e;border-radius:12px;padding:6px;background:#172438;color:inherit;text-decoration:none;text-align:center}a{width:calc(20% - 8px);overflow:hidden}button{font:inherit;padding:8px 14px;cursor:pointer}a:hover,button:hover{border-color:#7aeadf}canvas{margin:-24% auto 0;width:100%;max-width:212px;display:block;image-rendering:pixelated}input{width:100%;accent-color:#6fe7de;min-height:35px}@media(max-width:720px){a{width:calc(33.3% - 7px)}}@media(max-width:460px){a{width:calc(50% - 6px)}}</style>
<header><h1>潮坊信使 · 13 段动作</h1><button id="toggle">暂停</button></header><p>按动作进度同步对照。拖动滑块可逐姿势查看，点击角色下载对应 GIF。施法在此重复演示，下载文件单次播放。</p><input id="timeline" aria-label="进度" type=range min=0 max=1000 value=0>${body}
<script>const clips=${JSON.stringify(clips.map(({bytes,...clip})=>clip))},s=document.getElementById("timeline"),b=document.getElementById("toggle");let play=!matchMedia("(prefers-reduced-motion: reduce)").matches,then=performance.now();function label(){b.textContent=play?"暂停":"同步播放"}function draw(){clips.forEach((c,i)=>{if(!c.image?.naturalWidth)return;let t=Number(s.value)*c.total/1000;const [x,y,w,h]=c.steps.find(f=>(t-=f[4])<0)||c.steps.at(-1); const g=document.getElementById("f"+i).getContext("2d");g.clearRect(0,0,64,64);g.drawImage(c.image,x,y,w,h,0,0,64,64)})}
clips.forEach(c=>{c.total=c.steps.reduce((v,f)=>v+f[4],0);c.image=new Image;c.image.onload=draw;c.image.src="data:image/png;base64,"+c.src});label();b.onclick=()=>{play=!play;then=performance.now()-Number(s.value)*1.65;label()};s.oninput=()=>{play=false;label();draw()};setInterval(()=>{if(play&&!document.hidden){s.value=((performance.now()-then)%1650)/1.65;draw()}},40)</script></html>`,
);

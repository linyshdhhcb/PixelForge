import { strict as assert } from "node:assert";
import { readFileSync, existsSync, lstatSync, writeFileSync } from "node:fs";
import { verifyVox } from "../../../tools/voxel/voxel-verify-real";
import { VoxelRecipe } from "@/contracts/voxel";
import { readZip } from "@/lib/zip";
import sharp from "sharp";
import { open, openDigest, baseline } from "./suite";
import { digest } from "./probe";

const root = "artifacts/qa/quality-v1";
const partial = process.argv[2] === "--partial";
for (const p of ["artifacts","artifacts/qa",root]) assert(lstatSync(p).isDirectory());
function read(path:string, limit:number) {
  const st = lstatSync(path);
  assert(st.isFile() && st.size <= limit);
  return readFileSync(path);
}
let count = 0, delivered = 0, calls = 0, input = 0, output = 0;
const table = ["| 题号 | 阶段 | 已下载 PNG 数 | 请求 | 输入 / 输出 token | 秒 | 拒绝信号（含已恢复） |",
  "|---|---|---:|---:|---:|---:|---|"];
let model = "";
for (let i = 0; i < open.length; i+=3) {
  const layers: Array<{input:Buffer;left:number;top:number}> = [];
  let y = 0;
  for (const item of open.slice(i,i+3)) {
    const folder = root+"/"+item.id;
    if (partial && !existsSync(folder+"/metrics.json")) continue;
    assert(lstatSync(folder).isDirectory());
    const rec = JSON.parse(read(folder+"/metrics.json",262144).toString());
    assert(rec.id===item.id && rec.openDigest===openDigest && rec.baseline===baseline);
    assert(Number.isInteger(rec.calls) && rec.calls>=0 && rec.calls<=20);
    assert(["timeout","failed","delivered"].includes(rec.result));
    assert(["plan","launch","submit","produce","download","delivered"].includes(rec.stage));
    model ||= rec.fingerprint;
    assert(model && model===rec.fingerprint);
    count++;
    const ok = rec.result==="delivered";
    if (ok) delivered++;
    calls += rec.calls;
    const { plan,recipe } = rec.modelUsage ?? {plan:{},recipe:{}};
    const a = (plan.inputTokens??0)+(recipe.inputTokens??0);
    const b = (plan.outputTokens??0)+(recipe.outputTokens??0);
    input+=a; output+=b;
    const keys = Object.keys(rec.files??{}).sort();
    const images: Buffer[] = [];
    for (const key of keys) {
      assert(/^\d+(-views)?\.(png|glb|vox|zip)$/.test(key));
      const data = read(folder+"/"+key,16777216);
      assert.equal(digest(data),rec.files[key]);
      if (key.endsWith(item.brief.voxel ? "-views.png" : ".png")) images.push(data);
    }
    if (ok) assert(images.length>0);
    if (ok && item.brief.voxel) {
      assert.equal(images.length,1);
      const zip = readZip(read(folder+"/0.zip",16777216),{maxEntries:8,maxEntryBytes:16777216,maxTotalBytes:33554432});
      const recipe = VoxelRecipe.parse(JSON.parse(Buffer.from(zip.read("recipe.json")).toString()));
      verifyVox(recipe,read(folder+"/0.vox",16777216));
      for (const [name,key] of [["model.vox","0.vox"],["model.glb","0.glb"],["views.png","0-views.png"]] as const)
        assert.equal(digest(zip.read(name)),rec.files[key]);
    }
    const codes = new Set<string>([...(rec.errors??[]).filter(Boolean),
      ...(rec.validationFailures??[]).map((x:{code:string})=>x.code), ...(rec.limit?["call_limit"]:[])]);
    for (const code of codes) assert(/^[a-z0-9_-]+$/i.test(code));
    table.push(`| ${item.id} | ${rec.stage}${rec.result==="timeout"?" 超时":""} | ${images.length} | ${rec.calls} | ${a} / ${b} | ${Math.round(rec.ms/1000)} | ${[...codes].join(", ")||"—"} |`);
    const label = item.id+"  "+rec.result+(ok?"":"  "+rec.stage);
    layers.push({input:Buffer.from(`<svg width="1060" height="30"><text x="12" y="22" font-family="monospace" font-size="18" fill="${ok?"#a3f7da":"#ffbb88"}">${label}</text></svg>`),left:0,top:y});
    y+=34;
    let x = 12, height = 0;
    for (const data of images) {
      const img = sharp(data,{limitInputPixels:16777216});
      const {width:w,height:h} = await img.metadata();
      const scale = Math.min(4,Math.max(1,Math.floor(1024/w)));
      assert(w<=1024);
      if (x+w*scale>1050) { y+=height+8; height=0; x=12; }
      layers.push({input:await img.resize(w*scale,h*scale,{kernel:"nearest"}).png().toBuffer(),left:x,top:y});
      height = Math.max(height,h*scale);
      x+=w*scale+12;
    }
    y+=height+16;
  }
  if (y) writeFileSync(root+"/"+open[i]!.id[0]+".png",await sharp({create:{width:1060,height:y,channels:3,background:"#293144"}}).composite(layers).png().toBuffer());
}
console.log({count,delivered,calls,input,output});
if (!partial) {
  assert.equal(count,30);
  writeFileSync(root+"/results.md",table.join("\n")+"\n");
}

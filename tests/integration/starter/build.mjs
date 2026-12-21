// Offline build only. Source directories are isolated, never the active user's data.
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { Database } from "bun:sqlite";
import { decode } from "fast-png";
import { Db } from "@/server/db/connection";
import { migrate } from "@/server/db/migrate";
import { readZip, writeZip } from "@/lib/zip";
import { canonicalDigest } from "@/domain/canonical-json";
import { defaultStyle } from "@/domain/style-presets";
import { countLibraryAssets } from "@/server/catalog/library-membership";
const names={
 prj_aa47d31b24cf40ed84e7bb5139769429:"一亩仙田",
 prj_1fe197e64f5b4a218337bc5ef6de061e:"一亩仙田 · 地形对比 PixelBolt",
 prj_ca89ebc66d44438b9a58123702420545:"钢铁余烬",
 prj_89c57e094bf44325a3140dd986ede483:"钢铁余烬 · 防线工程",
 prj_f56a2bc83ea94cd6b74a0c6756d6ceaf:"钢铁余烬 · 回收零件",
 prj_c97ca7512df342a98d402f1f9e5f445f:"钢铁余烬 · 虫潮入侵",
 prj_f263e0bd8a7549eb862a32c144eb491d:"深渊魔剑 · 十层地下城"
}

fs.mkdirSync("artifacts/qa/asset-quality",{recursive:true})
const dir=fs.mkdtempSync(path.resolve("artifacts/qa/asset-quality/starter-"))
const root=path.resolve(process.argv[2])
const db=new Database(path.join(root,"studio.sqlite"),{readonly:true})
const all=(sql,...args)=>db.query(sql).all(...args)
const tables=["projects","style_revisions","assets","asset_revisions","revision_edges","blobs","revision_files"]
const projects=[],styles=[],assets=[],revs=[],files=[],edges=[],blobs=[]
const records={projects,style_revisions:styles,assets,asset_revisions:revs,revision_edges:edges,blobs,revision_files:files}
const sha=b=>new Bun.CryptoHasher("sha256").update(b).digest("hex")
const sanitized=new Map()
const bytesFor=h=>sanitized.get(h)??fs.readFileSync(path.join(root,"blobs/sha256",h.slice(0,2),h))
db.exec('BEGIN')
for(const [id,name] of Object.entries(names)){
 const [project]=all("select * from projects where id=?",id)
 projects.push({...project,name})
 const [style]=all("select * from style_revisions where id=?",project.active_style_revision_id)
 const clean=defaultStyle()
 styles.push({...style,payload_json:JSON.stringify(clean),payload_digest:canonicalDigest(clean)})
 const approved=all("select * from assets where project_id=? and archived_at is null and approved_revision_id is not null order by id",id)
 for(const a of approved){
  const [rev]=all("select * from asset_revisions where id=? and status='approved' and origin='generation'",a.approved_revision_id)
  assert(rev&&rev.project_id===id&&rev.asset_id===a.id)
  assert.equal(canonicalDigest(JSON.parse(rev.payload_json)),rev.payload_digest)
  assets.push({...a,name:a.name.replace(/[^\p{L}\p{N}\p{M} ·•+《》、（）()_.—-]/gu,"·")})
  revs.push({...rev,number:1,predecessor_id:null,style_revision_id:style.id})
  files.push(...all("select * from revision_files where revision_id=? and role in ('metadata','normalized') order by role",rev.id))
  edges.push(...all("select * from revision_edges where from_revision_id=? order by role,ordinal",rev.id))
 }
}
assert.equal(assets.length,976)
for(const h of new Set(files.map(f=>f.blob_sha256)))blobs.push(all("select * from blobs where sha256=?",h)[0])
db.exec("COMMIT")
// Give the published copy a separate identity from the authoring workspace.
const namespace = id => id.split("_")[0]+"_"+sha("demo-collection/"+id).slice(0,32)
for(const table of Object.values(records))for(const row of table)for(const [key,id] of Object.entries(row)){
 if(typeof id==="string" && /^(prj|rev|ast|sty|fil|edg)_[0-9a-f]{32}$/.test(id))row[key]=namespace(id)
}
const p=projects.at(-1).id
const allowed=new Set("version asset type variant size engine imageFile preview pivot logicalSize action direction totalDurationMs markers anchorPoints playback".split(" "))
for(const b of blobs.filter(b=>b.mime==="application/json")){
 const bytes=bytesFor(b.sha256)
 assert.equal(sha(bytes),b.sha256)
 const clean=Buffer.from(JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(bytes)).filter(([k])=>allowed.has(k)))))
 const id=sha(clean)
 sanitized.set(id,clean)
 for(const f of files)if(f.blob_sha256===b.sha256)f.blob_sha256=id
 b.sha256=id;b.bytes=clean.length
}
blobs.splice(0,blobs.length,...new Map(blobs.map(b=>[b.sha256,b])).values())
function source(prefix,part="",clip=false){
 const a=assets.find(a=>a.project_id===p&&a.name.startsWith(prefix+" ")&&a.name.includes(part))
 assert(a,prefix+part)
 const revisionId=a.approved_revision_id
 const file=role=>files.find(f=>f.revision_id===revisionId&&f.role===role)
 const f=file('normalized'),{width,height}=decode(bytesFor(f.blob_sha256))
 const item={revisionId,fileId:f.id,assetId:a.id,sha256:f.blob_sha256,size:[width,height],title:a.name,slot:prefix}
 if(clip){
 const {preview,pivot}=JSON.parse(bytesFor(file('metadata').blob_sha256))
 Object.assign(item,{frames:preview.frames,playback:preview.playback,pivot:pivot||[32,56]})
 }
 return item
}
const moves={}
for(const [d,part] of Object.entries({S:"南",E:"东",N:"北",W:"东"})){
 moves[d+"-walk"]=source("A0002",part,true)
 moves[d+"-idle"]=source("A0001",d==="S"?"东":part,true)
 moves[d+"-cast"]=source("A0011",part,true)
}
const board={...source("A0081"),columns:14,rows:10,tile:32,entry:[224,264],goal:[224,120],blocked:[],road:Array(140).fill(0),planes:[[0,0,32,32]],shore:"none"}
const objects=[["A0090",224,93],["A0337",112,107],["A0338",336,107],["A0346",75,233],["A0345",365,233]].map(([key,x,y],i)=>{
 const a=source(key)
 board.blocked.push([Math.floor(x/32),Math.floor((y-15)/32)])
 return {...a,binding:a.revisionId,foot:[x,y],offset:[x-32,y-64],occlusion:y-15,door:i===0}
})
const interaction={...source("A0352","",true),at:[224,98],divisor:1,radius:62}
const spell=source("A0375","完整序列",true)
const setId="set_"+sha(p).slice(0,32)
const body={version:"playback/1",projectId:p,setId,manifest:canonicalDigest(moves),units:{time:"ms",space:"px",origin:"top-left"},layout:canonicalDigest(board),board,objects,props:[{id:interaction.revisionId,name:interaction.title}],interaction,spell,moves,events:{cast:0,interact:"nearby"},integrity:{checked:19,missing:0}}
const scene=JSON.stringify({...body,digest:canonicalDigest(body),candidate:false,versions:[{id:setId,current:true,candidate:false,number:1}]})
const gdFiles=[]
function gdText(path,text){gdFiles.push({path,bytes:Buffer.from(text),compress:true})}
gdText("project.godot",'config_version=5\n[application]\nconfig/name="Abyss Blade"\nrun/main_scene="res://Main.tscn"\n[display]\nwindow/size/viewport_width=448\nwindow/size/viewport_height=320\n[rendering]\nrenderer/rendering_method="gl_compatibility"\ntextures/canvas_textures/default_texture_filter=0\n')
gdText("Main.tscn",'[gd_scene load_steps=2 format=3]\n[ext_resource type="Script" path="res://main.gd" id="1"]\n[node name="Dungeon" type="Node2D"]\nscript = ExtResource("1")\n')
gdText("main.gd",fs.readFileSync("tests/integration/starter/dungeon.gd","utf8"))
gdText("scene.json",scene)
for(const h of new Set([board,...objects,interaction,spell,...Object.values(moves)].map(o=>o.sha256)))gdFiles.push({path:h+".png",bytes:bytesFor(h),compress:false})
const godot=writeZip(gdFiles,new Date("2026-12-20T00:00:00Z"))
const unsafe =
  /(?:\bsk-[\w-]{12,}|\b[A-Za-z]:[\\/]|\/(?:home|Users|root|tmp)\/|https?:\/\/|\b\w+@[\w.-]+\.\w+|\b(?:codex|deepseek|claude|acp)\b|"(?:apiKey|prompt|executionId|baseUrl|accessToken|sessionId|agentId)"\s*:)/i;
function audit(text, name) {
  const match = text.match(unsafe);
  if (match) throw Error("Review blocked field in " + name + " at " + match.index);
}
for (const r of revs) {
  r.job_attempt_id = null;
  r.origin = "import";
  const t = JSON.parse(r.technical_report_json),
    { name, form, profile, size, variant, palette } = t.spec;
  r.technical_report_json = JSON.stringify({
    example: true,
    ...(r.project_id === p && { starterScene: true }),
    bindingOnly: !!t.bindingOnly,
    engineVersion: t.engineVersion,
    spec: { name, form, profile, size, variant, palette },
    origin: "starter/2",
  });
}
const entries = [];
for (const b of blobs) {
  const bytes = bytesFor(b.sha256);
  assert.equal(sha(bytes), b.sha256);
  assert.equal(b.bytes, bytes.length);
  if (b.mime === "image/png") {
    const img = decode(bytes);
    assert(img.width * img.height <= 4194304);
    for (let i = 8; i < bytes.length; i += 12 + new DataView(bytes.buffer, bytes.byteOffset + i, 4).getUint32(0)) {
      assert(
        ["IHDR", "IDAT", "IEND", "PLTE", "tRNS", "sRGB", "gAMA", "pHYs"].includes(
          Buffer.from(bytes.subarray(i + 4, i + 8)).toString(),
        ),
        "unreviewed PNG chunk",
      );
    }
  } else {
    assert.equal(b.mime, "application/json");
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    JSON.parse(text);
    audit(text, b.sha256);
  }
  entries.push({ path: b.sha256, bytes, compress: b.mime === "application/json" });
}
const literal = (v) => (typeof v === "string" ? "'" + v.replaceAll("'", "''") + "'" : v === null ? "NULL" : String(v));
const sql =
  tables
    .flatMap((t) =>
      records[t].map(
        (r) =>
          "INSERT INTO " +
          t +
          " (" +
          Object.keys(r).join(",") +
          ") VALUES (" +
          Object.values(r).map(literal).join(",") +
          ");",
      ),
    )
    .join("\n") + "\n";
audit(sql, "sql");
audit(scene, "scene");
const gd = readZip(godot);
for (const file of gd.paths) if (!file.endsWith(".png")) audit(Buffer.from(gd.read(file)).toString(), file);
const verify = new Db(":memory:");
migrate(verify);
verify.transaction(() => {
  verify.exec("pragma defer_foreign_keys=ON");
  verify.exec(sql);
  assert.deepEqual(verify.all("pragma foreign_key_check"), []);
});
const counts = {
  projects: projects.length,
  cards: projects.reduce((a, b) => a + countLibraryAssets(verify, b.id), 0),
  assets: revs.filter((r) => !JSON.parse(r.technical_report_json).bindingOnly).length,
  animated: revs.filter((r) => JSON.parse(r.technical_report_json).spec.form === "clip").length,
  files: entries.length,
  stages: edges.filter((e) => e.role === "stage-source").length,
};
const output = {
  "initialize.sql": Buffer.from(sql),
  "media.zip": writeZip(entries,new Date("2026-12-20T00:00:00Z")),
  "scene.json": Buffer.from(scene + "\n"),
  "godot.zip": godot,
};
const manifest = {
  version: "starter/2",
  schema: 28,
  license: "MIT",
  projectId: p,
  counts,
  files: Object.fromEntries(
    Object.entries(output).map(([key, bytes]) => [key, { sha256: sha(bytes), size: bytes.length }]),
  ),
  sources: [{source:"PixelForge game demo collection",license:"MIT",projects:projects.map(project=>project.id)}],
  revisions: revs.map((r) => ({
    project: r.project_id,
    id: r.id,
    files: files.filter((f) => f.revision_id === r.id).map((f) => f.blob_sha256),
  })),
};
const meta = JSON.stringify(manifest, null, 2) + "\n";
audit(meta, "manifest");
for (const [file, data] of Object.entries({ ...output, "manifest.json": meta }))
  fs.writeFileSync(path.join(dir, file), data);

verify.close();
db.close();
console.log(JSON.stringify({ dir, counts, digest: sha(meta) }));

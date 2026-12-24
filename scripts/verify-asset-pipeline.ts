import {openBench} from "../tests/benchmarks/bench/live";
import {JobRunner} from "@/server/jobs/runner";
import {readRun} from "@/server/generation/planning/asset-harness";
import type {PlanIR} from "@/contracts/asset-plan";
import {mkdirSync} from "node:fs";
import {createHash} from "node:crypto";
import assert from "node:assert/strict";

const suites:Record<string,object[]>={
 effect:[{key:"blast",name:"魔剑奥术爆破",profile:"effect",production:"hit-effect",size:64,effect:{element:"arcane",shape:"burst"},description:"紫金色魔剑命中特效，蓄势小星点，爆发为尖锐星芒和环形冲击波，碎片逐渐消散，末帧完全透明。一次播放。"}],
 terrain:["草地","泥土"].map((name,i)=>({key:i?"dirt":"grass",name,profile:"tile",production:"terrain-texture",size:32,description:name+"，俯视满铺无缝像素纹理，边缘纯底色，内部簇状细节，"+(i?"棕褐土和碎石":"绿色草叶和小花")})),
 style:["青铜药锄","青铜镰刀"].map((name,i)=>({key:i?"sickle":"hoe",name,profile:"prop",production:"equipment",size:32,description:name+"，仙田工具，木柄，深色描边，西北光，透明像素图"})),
};
const suite=Bun.argv[2]!;
const assets=suites[suite];
assert(assets);
const dir="artifacts/pipeline/"+suite+"-"+Date.now();
mkdirSync(dir,{recursive:true});
const {agent}=await (await fetch("http://127.0.0.1:3000/api/v1/settings")).json() as import("@/contracts/runtime-settings").RuntimeSettingsView;
assert(agent.mode==="local"&&agent.command.name==="Codex"&&agent.command.args.length===1);
process.env.PIXELFORGE_BENCH_CODEX_ACP=agent.command.args[0]!;
const ctx=await openBench(dir,24,true);
try{
 const project=await ctx.create("QA "+suite,"pixelbolt");
 const base="/api/v1/projects/"+project;
 console.log(dir,project);
 if(suite==="style"){
   const current=(await ctx.app.inject({url:base})).json();
   const locked=await ctx.app.inject({method:"PUT",url:base+"/style/locks",payload:{expectedActiveStyleRevisionId:current.style.id,locks:["palette"]}});
   assert.equal(locked.statusCode,200);
 }
 const {plan,planId}=await ctx.post<{plan:PlanIR;planId:string}>(base+"/generation/asset-plans",{
   prompt:"为游戏制作同一美术风格的像素素材",locale:"zh-CN",productionMode:"agent",
   intent:{summary:suite,assets},budget:{maxModelRuns:24,maxVariants:24,maxOutputBytes:16777216}});
 await Bun.write(dir+"/plan.json",JSON.stringify(plan,null,2));
 const selected=plan.slots.filter(s=>s.requirement==="required");
 for(const s of selected){console.log(s.id,s.engine?.id,s.blockedBy);assert(s.engine&&!s.blockedBy.length)}
 const {jobId}=await ctx.post<{jobId:string}>(base+"/generation/asset-runs",{planId,digest:plan.digest,
   slotIds:selected.map(s=>s.id),modelRuns:selected.reduce((n,s)=>n+s.engine!.modelRuns,0)},crypto.randomUUID());
 console.log(jobId);
 const runner=new JobRunner(ctx.studio,{workerId:"qa-"+suite,heartbeatMs:5000});
 while(["queued","running"].includes(ctx.studio.queue.getForProject(project,jobId).state))
   if(!await runner.runOnce())await Bun.sleep(600);
 const run=readRun(ctx.studio,project,jobId);
 await Bun.write(dir+"/result.json",JSON.stringify(run,null,2));
 const download=async(id:string,format:string)=>{
   const res=await ctx.app.inject({url:base+"/media/"+id+"/download?format="+format});
   assert.equal(res.statusCode,200);
   return res.rawPayload;
 };
 for(const s of run.slots){
   console.log(s.id,s.executionState,s.error);
   const a=s.artifact;
   assert(a&&s.executionState==="published");
   const stem=dir+"/"+s.id.replaceAll(":","-");
   const file=await download(a.fileId,"png");
   assert.equal(createHash("sha256").update(file).digest("hex"),a.sha256);
   await Bun.write(stem+".png",file);
   assert(a.metadataFileId);
   const meta=await download(a.metadataFileId,"json");
   await Bun.write(stem+".json",meta);
   const {style}=JSON.parse(meta.toString());
   assert.equal(style.digest,plan.styleDigest);
   assert.equal(style.revisionId,plan.styleRevisionId);
   console.log(style.paletteCoverage,style.lightFrom,style.warnings);
   if(suite==="effect"){
     const {envelope}=JSON.parse(meta.toString());
     assert(envelope.transparentEnd&&envelope.peakFrame>0&&envelope.peakMs<envelope.durationMs);
     assert.equal(a.preview?.playback,"once");
     console.log(envelope);
   }
   if(suite==="style"){
     assert.equal(style.paletteCoverage,1);
     assert.deepEqual(style.colors,plan.slots[0]!.spec.palette.colors);
   }
 }
 if(suite==="style"){
   const updated=await ctx.app.inject({method:"PUT",url:base+"/style/locks",payload:{expectedActiveStyleRevisionId:plan.styleRevisionId,locks:["palette","outline"]}});
   assert.equal(updated.statusCode,200);
   assert.notEqual(updated.json().style.id,plan.styleRevisionId);
   for(const s of run.slots)assert.equal(JSON.parse((await download(s.artifact!.metadataFileId!,"json")).toString()).style.revisionId,plan.styleRevisionId);
 }
 const derive=async(payload:object)=>{
   const {input,digest,budget}=await ctx.post<{input:object;digest:string;budget:number}>(base+"/generation/tool-plans",payload);
   const {jobId}=await ctx.post<{jobId:string}>(base+"/generation/tool-runs",{input,digest,budget},digest);
   await runner.runOnce();
   const job=ctx.studio.queue.getForProject(project,jobId);
   assert.equal(job.state,"succeeded");
   console.log("derived",jobId);
   return JSON.parse(job.result_json!).candidate;
 };
 if(suite==="terrain"){
   const settings={size:32,seed:39,roughness:.2,rotation:0,textures:run.slots.map(s=>({id:s.artifact!.revisionId,x:0,y:0})),
     corners:Array.from({length:9},(_,y)=>Array.from({length:13},(_,x)=>Number(Math.abs(x-6-2*Math.sin(y*.7))<1.6)))};
   const result=await derive({tool:"terrain",settings});
   const preview=(await ctx.app.inject({url:base+"/media/"+result.fileId})).rawPayload;
   await Bun.write(dir+"/map.png",preview);
   const {terrain}=await import("@/server/generation/engines/map/terrain");
   const patches=await Promise.all(run.slots.map(s=>download(s.artifact!.fileId,"png")));
   const same=await terrain(settings,patches),other=await terrain({...settings,seed:40},patches);
   assert(preview.equals(same.png)&&!preview.equals(other.png));
   assert.equal(same.metadata.seams.pairs,5504);
   assert(same.metadata.masks.some(m=>m.every(v=>v>0)));
   await ctx.post(base+"/assets/"+result.assetId+"/reviews",{revisionId:result.revisionId,decision:"approve",expectedActiveRevisionId:null});
   assert((await download(result.fileId,"png")).equals(preview));
   await Bun.write(dir+"/settings.json",JSON.stringify(settings));
 }
 console.log("verified",ctx.used());
}finally{await ctx.close()}

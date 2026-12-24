import path from "node:path";
import {mkdirSync} from "node:fs";
import {openBench} from "../tests/benchmarks/bench/live";
import {JobRunner} from "@/server/jobs/runner";
import {readRun} from "@/server/generation/planning/asset-harness";


const cases={
 farm:["一亩仙田","黑色发髻、金簪、青白长袍、蓝腰带、金扣、黑靴的修仙小药师，装备腰挂药囊。"],
 mech:["钢铁余烬","橙白重装机甲，深蓝关节、青色目镜、左臂固定深灰转管炮，右拳白色。"],
 knight:["深渊魔剑","金色封闭面甲、银色翼盔、蓝色披风的魔剑士，右手银剑，左手金色法球。"],
};
const name=Bun.argv[2] as keyof typeof cases;
if(!Object.hasOwn(cases,name))throw Error("Choose farm, mech or knight");
const [title,description]=cases[name];
const dir=path.resolve("artifacts/pipeline",name+"-"+Date.now());
mkdirSync(dir,{recursive:true});
const settings=await (await fetch("http://127.0.0.1:3000/api/v1/settings")).json() as import("@/contracts/runtime-settings").RuntimeSettingsView;
const agent=settings.agent;
if(agent.mode!=="local"||agent.command.name!=="Codex"||agent.command.args.length!==1)throw Error("Expected local Codex ACP");
process.env.PIXELFORGE_BENCH_CODEX_ACP=agent.command.args[0]!;


process.env.PIXELFORGE_VISUAL_REVIEW_CODEX_PATH=Bun.which("codex")!;
const preset=Bun.argv[3]??"idle-four";
const ctx=await openBench(dir,preset==="combat-four"?16:preset==="idle-eight"?12:9,true);
try{
 const prompt=description+"同一名原创 NPC，64x64 透明像素画。按规格生成所选方向和动作，待机时自然呼吸。精简几何像素块，保持装备与脸型，双脚固定。";
 const launch=await ctx.post<{project:{id:string};creationId:string}>("/api/v1/projects/launch",{
   name:title+" · 角色验收",pixelEnginePreference:"pixelbolt",autoGenerate:true,
   brief:{locale:"zh-CN",prompt,characterPreset:preset,productionMode:"agent"},
 },crypto.randomUUID());
 const project=launch.project.id,base="/api/v1/projects/"+project;
 const runner=new JobRunner(ctx.studio,{workerId:"qa-"+name,heartbeatMs:5000});
 const drain=async(job:string)=>{
   while(["queued","running"].includes(ctx.studio.queue.getForProject(project,job).state))
     if(!await runner.runOnce())await Bun.sleep(600);
   console.log(job,ctx.studio.queue.getForProject(project,job).state);
 };
 console.log(dir,project);
 await drain(launch.creationId);
 const jobId=ctx.studio.db.get<{id:string}>("SELECT id FROM jobs WHERE json_extract(request_json,'$.type')='asset-plan/1' AND project_id=:p",{p:project})?.id;
 if(!jobId)throw Error("Missing generation job");
 await Bun.write(path.join(dir,"ids.json"),JSON.stringify({project,jobId}));
 await drain(jobId);
 const run=readRun(ctx.studio,project,jobId);
 await Bun.write(path.join(dir,"result.json"),JSON.stringify(run,null,2));
 for(const slot of run.slots){
   console.log(slot.id,slot.executionState,slot.error);
   if(!slot.artifact){process.exitCode=1;continue}
   const file=await ctx.app.inject({url:base+"/media/"+slot.artifact.fileId+"/download?format=png"});
   if(file.statusCode!==200)throw Error("Download failed");
   const stem=path.join(dir,slot.id.split(":").pop()!);
   await Bun.write(stem+".png",file.rawPayload);
   const meta=await ctx.app.inject({url:base+"/media/"+slot.artifact.metadataFileId+"/download?format=json"});
   if(meta.statusCode!==200)throw Error("Metadata download failed");
   await Bun.write(stem+".json",meta.rawPayload);
 }
 const library=await ctx.app.inject({url:base+"/generation/motion-sets"});
 const result=library.json();
 await Bun.write(path.join(dir,"characters.json"),library.rawPayload);
 if(result.characters?.length!==1||result.characters[0].sources.length!==run.slots.length)throw Error("Missing character card");
 const other=await ctx.create("Isolation","pixelbolt");
 const empty=(await ctx.app.inject({url:"/api/v1/projects/"+other+"/generation/motion-sets"})).json();
 if(empty.characters?.length!==0||empty.clips.length)throw Error("Project isolation failed");
 for(const clip of result.clips){
   const route="/generation/motion-sets/"+clip.revisionId+"/layers";
   const archive=await ctx.app.inject({url:base+route});
   if(archive.statusCode!==200)throw Error(archive.body.slice(0,300));
   const stem=clip.clip.direction.toLowerCase()+"-"+clip.clip.action;
   await Bun.write(path.join(dir,stem+".zip"),archive.rawPayload);
   const denied=await ctx.app.inject({url:"/api/v1/projects/"+other+route});
   const missing=await ctx.app.inject({url:base+route.replace(clip.revisionId,"rev_missing")});
   for(const response of [denied,missing])if(response.statusCode!==404)throw Error("Expected 404 for unavailable revision: "+response.statusCode);
 }
 console.log("Verified library and isolation",result.characters[0].sources.length);
}finally{await ctx.close()}

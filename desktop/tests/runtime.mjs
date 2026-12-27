import { spawn } from "node:child_process";
import {resolve,join} from "node:path";
import {readFileSync} from "node:fs";
import {once} from "node:events";
import assert from "node:assert/strict";
import {createInterface} from "node:readline";
const cwd=process.argv.slice(2).find(arg=>arg!=="--voxel")||readFileSync("desktop/bundle/current","utf8").trim();
const env={...process.env,PF_HOME:resolve("artifacts/windows/runtime-test"),PATH:process.env.SystemRoot+"\\System32"};
for(const key of Object.keys(env))if(/^(OPENAI_|PIXELFORGE_)/i.test(key))delete env[key];
const voxel = process.argv.includes("--voxel");
if (voxel) env.PIXELFORGE_VOXEL = "1";
const proc=spawn(join(cwd,"node.exe"),[resolve("desktop/runtime/host.mjs")],{env,cwd,windowsHide:true,stdio:["pipe","pipe","inherit"]});
const done=once(proc,"exit");
let ok=false;
try{
 for await(const line of createInterface({input:proc.stdout})){
  if(!line.startsWith("READY "))continue;
  const url=new URL(line.slice(6)),token=url.hash.slice(1);
  const health=url.origin+"/api/v1/health";
  assert.equal((await fetch(health)).status,403);
  const login=()=>fetch(url,{method:"POST",headers:{"x-launch":token}});
  const grant=await login();assert.equal(grant.status,204);
  assert.equal((await login()).status,403);
  const headers={cookie:grant.headers.get("set-cookie").split(";")[0]};
  const capabilities=await fetch(url.origin+"/api/v1/generation/capabilities",{headers});
  assert.equal(capabilities.status,200);
  assert.equal((await capabilities.json()).voxel,voxel);
  for(const path of ["/","/api/v1/health","/api/v1/projects","/settings","/library","/PixelForge/games/yimu-xiantian/","/PixelForge/games/gangtie-yujin/","/PixelForge/games/shenyuan-mojian/"]){
   const response=await fetch(url.origin+path,{headers});
   console.log(path,response.status);
   assert(response.ok);
   if(path.endsWith("health"))assert((await response.json()).worker.workers.length>0);
  }
  ok=true;break;
 }
}finally{proc.stdin.end()}
assert.equal((await done)[0],0);assert(ok);

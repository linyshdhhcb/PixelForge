// Run in a clean checkout with the pinned Bun and Windows x64 Node installed.
import {cpSync, copyFileSync, existsSync, mkdirSync, readFileSync, mkdtempSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {resolve,dirname,join} from "node:path";
import {fileURLToPath} from "node:url";
import {publishBuild,withBuildLock} from "./cache.mjs";
import {sections,trackedRuntimeFiles} from "./inputs.mjs";
const here=dirname(fileURLToPath(import.meta.url)),root=resolve(here,"..");
if(process.platform!=="win32"||process.arch!=="x64")throw Error("Expected Windows x64");
const files=trackedRuntimeFiles(root);
const store=join(here,"bundle");
mkdirSync(store,{recursive:true});
withBuildLock(store, () => {
  const python=join(store,"python-3.14.4-embed-amd64.zip");
  const sha="cda80a9b1e75c0f1b4f9872ca1b417f0d19bce32facc811aea9180e70fad5fb9";
  if(!existsSync(python))execFileSync("curl.exe",["-fsSL","--max-time","180","https://www.python.org/ftp/python/3.14.4/python-3.14.4-embed-amd64.zip","-o",python]);
  if(createHash("sha256").update(readFileSync(python)).digest("hex")!==sha)throw Error("Unexpected Python runtime checksum");
  const dir=mkdtempSync(join(store,"app-"));
  const embedded=join(dir,"python");
  mkdirSync(embedded);
  execFileSync("tar.exe",["-xf",python,"-C",embedded]);
  for(const f of files){
   const dest=join(dir,f);
   mkdirSync(dirname(dest),{recursive:true});
   copyFileSync(join(root,f),dest);
  }
  const probe=execFileSync(join(embedded,"python.exe"),["-I","-S","-B",join(dir,sections)],{
   input:JSON.stringify({height:12,palette:["#112233","#ddeeff"],code:"def section(z):\n    px(15,15,1)"}),timeout:10000,windowsHide:true
  });
  if(probe.length!==12*1024||probe[495]!==2)throw Error("Bundled slice interpreter failed");
  copyFileSync(process.execPath,join(dir,"node.exe"));
  const bun=execFileSync("bun",["-e","console.log(process.execPath)"],{encoding:"utf8"}).trim();
  copyFileSync(bun,join(dir,"bun.exe"));
  const run=(bin,args,cwd=dir)=>execFileSync(join(dir,bin+".exe"),args,{cwd,stdio:"inherit",windowsHide:true,env:{...process.env,NEXT_TELEMETRY_DISABLED:"1"}});
  run("bun",["install","--frozen-lockfile","--linker","hoisted"]);
  const next=["web/node_modules/next","node_modules/next"].find(n=>existsSync(join(dir,n)));
  run("node",[join(dir,next,"dist/bin/next"),"build","--webpack"],join(dir,"web"));
  cpSync(join(here,"runtime"),dir,{recursive:true});
  publishBuild(store,dir);
  console.log("Ready",dir);
});

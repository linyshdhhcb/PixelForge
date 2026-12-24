// Run in a clean checkout with the pinned Bun and Windows x64 Node installed.
import {copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, mkdtempSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {resolve,dirname,join} from "node:path";
import {fileURLToPath} from "node:url";
const here=dirname(fileURLToPath(import.meta.url)),root=resolve(here,"..");
if(process.platform!=="win32"||process.arch!=="x64")throw Error("Expected Windows x64");
const store=join(here,"bundle");
mkdirSync(store,{recursive:true});
const dir=mkdtempSync(join(store,"app-"));
const git=(...args)=>execFileSync("git",args,{cwd:root,encoding:"utf8"});
const files=git("ls-files","-z","package.json","bun.lock","tsconfig.json","LICENSE","THIRD_PARTY_NOTICES.md","starter","schemas","src","scripts","resources","vendor","web/app","web/public","web/shared","web/features","web/package.json","web/tsconfig.json","web/next.config.ts","demos").split("\0");
for(const f of files){
 if(!f||/\.test\.ts$|\/tests\/|\.env|\.psd$|\.py$/.test(f))continue;
 const dest=join(dir,f);
 mkdirSync(dirname(dest),{recursive:true});
 copyFileSync(join(root,f),dest);
}
copyFileSync(process.execPath,join(dir,"node.exe"));
const bun=execFileSync("bun",["-e","console.log(process.execPath)"],{encoding:"utf8"}).trim();
copyFileSync(bun,join(dir,"bun.exe"));
const run=(bin,args,cwd=dir)=>execFileSync(join(dir,bin+".exe"),args,{cwd,stdio:"inherit",windowsHide:true,env:{...process.env,NEXT_TELEMETRY_DISABLED:"1"}});
run("bun",["install","--frozen-lockfile","--linker","hoisted"]);
const next=["web/node_modules/next","node_modules/next"].find(n=>existsSync(join(dir,n)));
run("node",[join(dir,next,"dist/bin/next"),"build","--webpack"],join(dir,"web"));
writeFileSync(join(store,"current"),dir);
console.log("Ready",dir);

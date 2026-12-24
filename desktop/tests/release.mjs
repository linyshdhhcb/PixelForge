// Read-only verification. Run from the checkout that built the local release.
import {readFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import assert from "node:assert/strict";
import {check} from "../runtime/update.mjs";
const {version}=JSON.parse(readFileSync("desktop/tauri.conf.json","utf8"));
const repo="linyshdhhcb/PixelForge",tag="v"+version;
const run=(name,...args)=>execFileSync(name,args,{encoding:"utf8"}).trim();
const draft=process.argv.includes("--draft");
const release=JSON.parse(run("gh","release","view",...(draft?[tag]:[]),"--repo",repo,"--json","tagName,isDraft,isPrerelease,assets,targetCommitish"));
assert.equal(release.tagName,tag);
assert.equal(release.isDraft,draft);
assert(!release.isPrerelease);
const head=run("git","rev-parse","HEAD");
if(!draft){
 assert.equal(run("git","rev-parse",tag+"^{commit}"),head);
 assert.equal(run("gh","api","repos/"+repo+"/releases/latest","--jq",".tag_name"),tag);
}
const name="PixelForge_"+version+"_x64-setup.exe";
const read=f=>readFileSync("desktop/out/release/"+f);
assert.equal(release.assets.length,4);
for(const f of [name,name+".sig","latest.json","SHA256SUMS.txt"]){
 const a=release.assets.find(a=>a.name===f);
 const data=read(f);
 assert.equal(a.state,"uploaded");
 assert.equal(a.size,data.length);
 assert.equal(a.digest,"sha256:"+createHash("sha256").update(data).digest("hex"));
 console.log(f,a.size,"OK");
}
const manifest=JSON.parse(read("latest.json"));
assert.equal(manifest.version,version);
const platform=manifest.platforms["windows-x86_64"];
assert.equal(platform.url,"https://github.com/"+repo+"/releases/download/"+tag+"/"+name);
assert.equal(platform.signature,read(name+".sig").toString().trim());
check(read(name),platform.signature,version);

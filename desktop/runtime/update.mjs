import {readFileSync,writeFileSync,mkdtempSync} from "node:fs";
import {createHash,verify,createPublicKey} from "node:crypto";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {pathToFileURL} from "node:url";
import assert from "node:assert/strict";
const repo="https://github.com/linyshdhhcb/PixelForge/releases/";
const decode=s=>Buffer.from(s,"base64");
export function check(bytes,signature,version){
 const pub=decode(decode(readFileSync(new URL("./windows.pub",import.meta.url),"utf8")).toString().split("\n")[1]);
 const [,packet,comment,global]=decode(signature).toString().trim().split(/\r?\n/);
 const sig=decode(packet);
 assert(pub.length===42&&sig.length===74&&sig.toString("ascii",0,2)==="ED"&&pub.subarray(2,10).equals(sig.subarray(2,10)));
 assert(comment.startsWith("trusted comment: ")&&comment.endsWith("\tversion:"+version));
 const key=createPublicKey({key:Buffer.concat([Buffer.from("302a300506032b6570032100","hex"),pub.subarray(10)]),format:"der",type:"spki"});
 const raw=sig.subarray(10);
 assert(verify(null,Buffer.concat([raw,Buffer.from(comment.slice(17))]),key,decode(global)));
 assert(verify(null,createHash("blake2b512").update(bytes).digest(),key,raw));
}
export function newer(v,current){
 assert(/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(v));
 const value=s=>s.split(".").reduce((n,i)=>n*1000000n+BigInt(i),0n);
 return value(v)>value(current)
}
export async function update(current,expected,get=fetch){
 const response=await get(repo+"latest/download/latest.json",{signal:AbortSignal.timeout(12000)});
 assert(response.ok);
 const {version,platforms}=await response.json();
 if(!newer(version,current))return "current";
 const {signature,url}=platforms["windows-x86_64"];
 assert(url===repo+"download/v"+version+"/PixelForge_"+version+"_x64-setup.exe"&&signature);
 if(!expected)return version;
 assert.equal(expected,version);
 const r=await get(url,{signal:AbortSignal.timeout(1200000)});
 assert(r.ok);
 const bytes=Buffer.from(await r.arrayBuffer());
 check(bytes,signature,version);
 const path=join(mkdtempSync(join(tmpdir(),"PixelForge-")),"setup.exe");
 writeFileSync(path,bytes,{flag:"wx"});
 return path
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 update(process.argv[2],process.argv[3]).then(console.log).catch(()=>process.exitCode=1);
}

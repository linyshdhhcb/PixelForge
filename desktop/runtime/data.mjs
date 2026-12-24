import fs from "node:fs";
import {join} from "node:path";
import {createHash,randomUUID} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import assert from "node:assert/strict";
const [home,op]=process.argv.slice(2);
const data=join(home,"data"),store=join(home,"snapshots"),stage=join(home,"pending-"+randomUUID());
fs.mkdirSync(store,{recursive:true});
function move(a,b){
 for(let i=0;;i++){
 try{return fs.renameSync(a,b)}catch(e){
 if(i>=30||!["EPERM","EBUSY","EACCES"].includes(e.code))throw e;
 Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,100);
 }
 }
}
function inspect(dir){
 assert(!fs.lstatSync(dir).isSymbolicLink());
 const entries=[];
 function walk(path){
 for(const name of fs.readdirSync(path).sort()){
 const p=join(path,name),st=fs.lstatSync(p);
 assert(!st.isSymbolicLink());
 if(st.isDirectory())walk(p);
 else{
 assert(st.isFile());
 if(/^studio\.sqlite-(wal|shm)$/.test(name))continue;
 entries.push([p.slice(dir.length+1),createHash("sha256").update(fs.readFileSync(p)).digest("hex")]);
 }
 }
 }
 walk(dir);
 for(const suffix of ["-wal","-journal"])assert(!fs.statSync(join(dir,"studio.sqlite"+suffix),{throwIfNoEntry:false})?.size);
 const db=new DatabaseSync(join(dir,"studio.sqlite"),{readOnly:true});
 try{
 assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check,"ok");
 const history=db.prepare("select version,checksum from schema_migrations order by version").all().map(r=>[r.version,r.checksum]);
 assert(history.length);
 return {version:1,history,entries};
 }finally{db.close()}
}
const current=inspect(data);
if(op==="backup"){
 fs.mkdirSync(stage);
 fs.cpSync(data,join(stage,"data"),{recursive:true,filter:p=>!p.endsWith("studio.sqlite-shm")});
 assert.deepEqual(inspect(join(stage,"data")),current);
 fs.writeFileSync(join(stage,"manifest.json"),JSON.stringify(current));
 move(stage,join(store,String(Date.now())));
}else{
 assert(["restore","import"].includes(op));
 const latest=fs.readdirSync(store).filter(n=>/^\d{13}$/.test(n)).sort().at(-1);
 const source=op==="import"?join(home,"import"):join(store,latest);
 const expected=inspect(join(source,"data"));
 if(op==="restore")assert.deepEqual(expected,JSON.parse(fs.readFileSync(join(source,"manifest.json"))));
 assert.deepEqual(expected.history,current.history.slice(0,expected.history.length));
 fs.cpSync(join(source,"data"),stage,{recursive:true});
 assert.deepEqual(inspect(stage),expected);
 const old=join(home,"rollback-"+Date.now());
 move(data,old);
 try{move(stage,data)}catch(e){move(old,data);throw e}
}

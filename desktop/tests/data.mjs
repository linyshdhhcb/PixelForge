import fs from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
const home=fs.mkdtempSync("artifacts/windows/data-"),dir=join(home,"data");
fs.mkdirSync(dir);
const db=new DatabaseSync(join(dir,"studio.sqlite"));
db.exec("create table schema_migrations(version integer, checksum text);insert into schema_migrations values(1,'abc')");
db.close();
function run(op,success=true){
 const r=spawnSync(process.execPath,["desktop/runtime/data.mjs",home,op]);
 if(success&&r.status)console.error(r.stderr.toString());
 assert.equal(r.status===0,success);
}
const file=join(dir,"sample");
fs.writeFileSync(file,"one");
run("backup");
fs.writeFileSync(file,"two");
fs.cpSync(dir,join(home,"import/data"),{recursive:true});
run("restore");
assert.equal(fs.readFileSync(file,"utf8"),"one");
assert(fs.readdirSync(home).some(n=>n.startsWith("rollback-")));
run("import");
const store=join(home,"snapshots");
fs.writeFileSync(join(store,fs.readdirSync(store)[0],"data/sample"),"bad");
run("restore",false);
assert.equal(fs.readFileSync(file,"utf8"),"two");
console.log("backup, restore, rollback, import and tamper rejection passed");

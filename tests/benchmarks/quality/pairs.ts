import {open,reserved} from "./suite";
import {strict as assert} from "node:assert";
import {lstatSync} from "node:fs";
const root="artifacts/qa/quality-v1";
const ids=reserved.flatMap((id,i)=>[...open.slice(i*3,i*3+3).map(it=>it.id),id]);
assert(new Set(ids).size===40 && process.argv[2]==="--confirm-80");
let stopped=false;
let cursor=0;
async function lane(){
  while(!stopped&&cursor<ids.length){
    const index=cursor++,id=ids[index]!;
    for(const v of (index%2?[2,1]:[1,2])){
      if(stopped)return;
      const cycle="q08-v"+v;
      const dir=root+"/"+cycle+"-"+id;
      if(!lstatSync(dir,{throwIfNoEntry:false})){
        const child=Bun.spawn([process.execPath,"tests/benchmarks/quality/real.ts","--pair-real",id,cycle],
          {stdout:"ignore",stderr:"inherit"});
        if(await child.exited && !await Bun.file(dir+"/metrics.json").exists()){stopped=true;throw Error("missing order");}
      }
      const file=dir+"/metrics.json";
      assert(lstatSync(dir).isDirectory()&&lstatSync(file).isFile());
      const m=await Bun.file(file).json();
      assert(m.id===id&&m.cycle===cycle&&m.calls<=20);
      if([401,402,403].includes(m.lastStatus)){stopped=true;throw Error("provider unavailable");}
      console.log(id,"recorded");
    }
  }
}
await Promise.all(Array.from({length:3},lane));
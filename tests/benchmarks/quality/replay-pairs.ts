import {replayPair,type DraftTrace} from "@/agent/draft-evidence";
import {open,reserved,openDigest} from "./suite";
import {strict as assert} from "node:assert";
console.log("version,id,tool,valid,previous,fallback,reason");
for(const id of [...open.map(r=>r.id),...reserved])for(const v of [1,2]){
  const rec=await Bun.file("artifacts/qa/quality-v1/q08-v"+v+"-"+id+"/metrics.json").json();
  assert(rec.id===id&&rec.openDigest===openDigest);
  if(!rec.traces.length)console.log([v,id,"unavailable",0,"","","no_pool"].join(","));
  for(const trace of rec.traces as DraftTrace[]){
    const valid=trace.events.filter(e=>e.kind==="valid").length;
    const r=replayPair(trace,{first:"unknown",second:"unknown",protectedArea:"unknown"});
    console.log([v,id,trace.tool,valid,r.previous,r.proposed,r.reason].join(","));
  }
}
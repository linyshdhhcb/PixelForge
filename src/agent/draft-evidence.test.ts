import { expect, test } from "bun:test";
import { z } from "zod";
import sharp from "sharp";
import { makeTestStudio } from "@/server/testing";
import { runPlanner } from "./pi-session";
import { draftRecorder, replayPair, withDraftEvidence, type DraftTrace, type PairAssessment } from "./draft-evidence";

const base: PairAssessment = {first:"acceptable",second:"unknown",protectedArea:"intact"};
const cases: [string, number[], boolean, Partial<PairAssessment>,number|null, string][] = [
  ["tie",[4,4],false,{},1,"no_evidence"],
  ["tie target improved",[4,4],false,{second:"improved"},2,"target_improved"],
  ["both bad",[2,4],false,{first:"bad",second:"bad"},null,"both_bad"],
  ["both bad explicit",[4,2],true,{first:"bad",second:"bad"},null,"both_bad"],
  ["one valid",[4],false,{},1,"single"],
  ["one bad",[4],false,{first:"bad"},null,"single"],
  ["protected",[4,5],false,{protectedArea:"changed",second:"improved"},1,"protection_changed"],
  ["unknown protection",[5,4],true,{protectedArea:"unknown"},1,"protection_unknown"],
  ["timeout after first",[5],false,{timedOut:true},1,"timeout"],
  ["timeout on bad",[4],false,{timedOut:true,first:"bad"},null,"timeout"],
  ["no image required for text evidence",[5,4],false,{second:"improved"},2,"target_improved"],
  ["no image for required visual check",[4,5],false,{second:"improved",needsImage:true},1,"text_only"],
];

for (const [name,scores,explicit,assessment,proposed,reason] of cases) {
  test("Q02 shadow: "+name,async () => {
    const studio = makeTestStudio();
    const requests: string[] = [];
    const service = Bun.serve({hostname:"127.0.0.1",port:0,async fetch(req) {
      const body = await req.json() as {messages:unknown[]};
      requests.push(JSON.stringify(body.messages));
      const chunk = (delta:object,finish_reason:string|null) => "data: "+JSON.stringify({
        id:"mock",object:"chat.completion.chunk",model:"local-test",choices:[{index:0,delta,finish_reason}]
      })+"\n\n";
      if (requests.length > scores.length) return new Response(chunk({role:"assistant"},null)+
        chunk({content:"done"},null)+chunk({},"stop")+"data: [DONE]\n\n",{headers:{"content-type":"text/event-stream"}});
      return new Response(chunk({role:"assistant"},null)+chunk({tool_calls:[{index:0,id:"result",type:"function",
        function:{name:"submit_pixel_art",arguments:JSON.stringify({index:requests.length})}}]},null)+
        chunk({},"tool_calls")+"data: [DONE]\n\n",{headers:{"content-type":"text/event-stream"}});
    }});
    const traces:DraftTrace[]=[];
    async function render() {
      requests.length=0;
      const result = await runPlanner({
        dataDir:studio.config.paths.dataDir,signal:AbortSignal.timeout(8000),
        execution:{production:"agent",agent:{mode:"builtin"},chat:{provider:"local",baseUrl:service.url.href+"v1",modelId:"fixture",imageInput:false}},
        instruction:"PRIVATE_INSTRUCTION",context:{subject:"PRIVATE_INPUT"},toolName:"submit_pixel_art",description:"Save",
        schema:z.object({index:z.number().int().min(1).max(2)}),draftLimit:scores.length===1?1:2,
        reviewDraft:({index})=>({score:scores[index-1]!,preferReviewed:explicit,feedback:"PRIVATE_FEEDBACK"}),
      });
      const png = await sharp({create:{width:4,height:4,channels:3,background:{r:result.value.index*100,g:20,b:40}}}).png().toBuffer();
      return {png,calls:requests.length,selected:result.value.index};
    }
    try {
      const off = await render();
      const shadow = await withDraftEvidence(traces,render);
      expect(shadow).toEqual(off);
      expect(shadow.calls).toBe(scores.length+1);
      expect(traces).toHaveLength(1);
      expect(JSON.stringify(traces)).not.toContain("PRIVATE");
      expect(replayPair(traces[0]!,{...base,...assessment})).toMatchObject({previous:off.selected,proposed,reason});
    } finally {
      await service.stop(true);
      studio.cleanup();
    }
  },20000);
}

test("Q02 only records allowed engines, isolates scopes and drops free text",async ()=>{
  expect(draftRecorder("submit_pixel_art","x",false)).toBeUndefined();
  const scopes:DraftTrace[][]=[[],[]];
  await Promise.all(scopes.map((records,i)=>withDraftEvidence(records,async()=>{
    await Promise.resolve();
    expect(draftRecorder("unadapted","x",false)).toBeUndefined();
    const writer=draftRecorder("submit_sections",String(i),false)!;
    writer.reject({path:"PRIVATE",code:"custom",reason:"PRIVATE"});
    writer.reject({path:"drawing",code:"custom",reason:"voxel_detached"});
    writer.add({kind:"pending"});
    writer.valid({a:1},3,undefined,false,true);
    writer.add({kind:"image",source:"feedback"});
    writer.valid({a:2},3,3,false,false);
    expect(records).toHaveLength(1);
    expect(records[0]?.model).toBe(String(i));
    expect(JSON.stringify(records)).not.toContain("PRIVATE");
    expect(JSON.stringify(records)).toContain("voxel_detached");
    expect(replayPair(records[0]!,{...base,second:"improved",needsImage:true}).proposed).toBe(2);
    for(let j=0;j<70;j++) writer.add({kind:"pending"});
    expect(replayPair(records[0]!,base).reason).toBe("incomplete");
  })));
});

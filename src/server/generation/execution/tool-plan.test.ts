import {test,expect} from "bun:test";
import {makeTestStudio} from "../../testing";
import {buildApi} from "../../api";
import {createProject} from "../../catalog/projects";
import {getRevision} from "../../catalog/assets";
import {fixture} from "../engines/derived-fixture";
import {readPngInfo} from "@/lib/media/png";

async function workspace(){
  const s=makeTestStudio(),api=buildApi(s);
  const p=createProject(s.db,s.clock,{name:"Local tools"}).id;
  const base="/api/v1/projects/"+p+"/generation/tool-";
  async function source(file:string){
    const png=await Bun.file("demos/yimu-xiantian/assets/"+file+".png").bytes();
    const {width,height}=readPngInfo(png)!;
    return fixture(s,p,await s.blobs.putBytes(png),width,height);
  }
  const plan=(payload:Record<string,unknown>)=>api.inject({url:base+"plans",method:"POST",payload});
  async function enqueue(payload:Record<string,unknown>,authorized=0){
    const draft=await plan(payload);
    expect(draft.statusCode).toBe(200);
    const {input,digest,budget}=draft.json();
    expect(budget).toBe(authorized);
    const submit=()=>api.inject({url:base+"runs",method:"POST",payload:{input,digest,budget},headers:{"idempotency-key":digest}});
    const submitted=await submit();
    expect(submitted.statusCode).toBe(200);
    const {jobId}=submitted.json();
    expect((await submit()).json().jobId).toBe(jobId);
    return jobId;
  }
  async function finish(jobId:string){
    await s.runner().runOnce();
    const job=s.queue.get(jobId)!;
    expect(job.state).toBe("succeeded");
    const {candidate}=JSON.parse(job.result_json!);
    const revision=getRevision(s.db,p,candidate.revisionId);
    expect(revision.status).toBe("candidate");
    expect(revision.files.find(f=>f.fileKey==="prop")!.id).toBe(candidate.fileId);
    return revision;
  }
  return {s,p,base,api,source,plan,enqueue,finish,close:async()=>{await api.close();s.cleanup()}};
}

test("queued grid plan validates size, public proxy, cancellation and real PNG",async()=>{
  const w=await workspace();
  try{
    const revision=await w.source("I001");
    const input={tool:"convert",revision,width:16,height:16,dither:true};
    expect((await w.plan({...input,width:33})).statusCode).toBe(422);
    expect((await w.api.inject({url:w.base+"sources",headers:{"x-pixelforge-public-proxy":"1"}})).statusCode).not.toBe(200);
    const sources=(await w.api.inject(w.base+"sources")).json();
    expect(sources.sources[0]).toMatchObject({id:revision,width:32});
    const cancelled=await w.enqueue({...input,dither:false});
    w.s.queue.requestCancel(w.p,cancelled);
    const rev=await w.finish(await w.enqueue(input));
    expect(w.s.queue.get(cancelled)?.state).toBe("cancelled");
    expect(readPngInfo(await w.s.blobs.read(rev.files[0]!.sha256))).toMatchObject({width:16,height:16});
  }finally{await w.close()}
});

test("terrain worker freezes all inputs and rejects invalid crops before enqueue",async()=>{
  const w=await workspace();
  try{
    const id=await w.source("map");
    const settings={size:16,seed:87,roughness:.18,rotation:1,textures:[{id,x:368,y:218},{id,x:309,y:149}],
      corners:[[0,1,1],[0,0,1],[1,0,1]]};
    expect((await w.plan({tool:"terrain",settings:{...settings,corners:[[0,3],[1,0]]}})).statusCode).toBe(422);
    expect((await w.plan({tool:"terrain",settings:{...settings,textures:[...settings.textures,{id,x:639,y:0}]}})).statusCode).toBe(422);
    const rev=await w.finish(await w.enqueue({tool:"terrain",settings}));
    expect(rev.technicalReport).toMatchObject({engineVersion:"corners/3",metadata:{rows:2,cols:2,seams:{pairs:64}}});
    expect(readPngInfo(await w.s.blobs.read(rev.files[0]!.sha256))).toMatchObject({width:32,height:32});
  }finally{await w.close()}
});

const paths=[{points:[[2,8],[8,1],[14,8],[8,15]],fill:"#469632",stroke:"#14141c"}];
test("worker vector path rejects scripts and publishes editable source for approved downloads",async()=>{
  const w=await workspace();
  try{
    const drawing={width:16,height:16,paths,nineSlice:{top:3,bottom:3,left:3,right:3}};
    expect((await w.plan({tool:"vector",drawing:{...drawing,svg:"<script/>"}})).statusCode).toBe(422);
    const rev=await w.finish(await w.enqueue({tool:"vector",drawing}));
    expect(rev.payload).toMatchObject({nineSlice:drawing.nineSlice});
    const root="/api/v1/projects/"+w.p;
    const url=root+"/media/"+rev.files.find(f=>f.fileKey==="prop")!.id+"/download?format=svg";
    expect((await w.api.inject(url)).statusCode).toBe(422);
    const approval=await w.api.inject({method:"POST",url:root+"/assets/"+rev.assetId+"/reviews",payload:{
      decision:"approve",revisionId:rev.id,expectedActiveRevisionId:null}});
    expect(approval.statusCode).toBe(200);
    expect((await w.api.inject(url)).body).toContain('id="shape-0"');
  }finally{await w.close()}
});

test("queued vector Agent retains configured provider and draws with the restricted tool",async()=>{
  const w=await workspace();
  let calls=0;
  const provider=Bun.serve({hostname:"127.0.0.1",port:0,async fetch(req){
    const body=await req.json() as {messages:{role:string}[]};
    const done=body.messages.some(m=>m.role==="tool");
    if(!done)calls++;
    function chunk(delta:unknown,finish_reason:string|null=null){
      return "data: "+JSON.stringify({id:"chat-vector",object:"chat.completion.chunk",model:"reply-test",
        choices:[{index:0,delta,finish_reason}]})+"\n\n";
    }
    return new Response(chunk({role:"assistant"})+(done?chunk({content:"Done"})+chunk({},"stop"):
      chunk({tool_calls:[{index:0,id:"v1",type:"function",function:{name:"submit_vector_paths",arguments:JSON.stringify({paths})}}]})+
      chunk({},"tool_calls"))+"data: [DONE]\n\n",{headers:{"content-type":"text/event-stream"}});
  }});
  try{
    const response=await w.api.inject({method:"PUT",url:"/api/v1/settings",payload:{revision:null,
      chat:{provider:"Local",modelId:"reply-test",baseUrl:provider.url.href+"v1",apiKey:"local-test-only"}}});
    expect(response.statusCode).toBe(200);
    const job=await w.enqueue({tool:"vector",drawing:{prompt:"Draw a crystal icon",width:16,height:16}},1);
    expect(w.s.queue.get(job)?.request_json).not.toContain("local-test-only");
    const rev=await w.finish(job);
    expect(calls).toBe(1);
    expect(rev.technicalReport).toMatchObject({engineVersion:"paths/1"});
  }finally{await provider.stop(true);await w.close()}
});

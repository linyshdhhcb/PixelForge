import { LibrarySearch } from "@/contracts/library";
import { searchLibrary } from "../../catalog/library";
import { expect, spyOn, test } from "bun:test";
import { defaultStyle } from "@/domain/style-presets";

import sharp from "sharp";
import { PlanBrief } from "@/contracts/asset-plan";
import { createProject } from "../../catalog/catalog";
import { openStudio } from "../../studio";
import { makeTestStudio } from "../../testing";
import { buildApi } from "../../api";
import { createAssetPlan, requestPlanRun } from "../planning/asset-harness";
import { lockedEngine } from "../engines/registry";


import { workspaceSummary } from "../../project-workspace/workspace-summary";

test("manual editing checks the active revision, palette and project before registering a candidate",async()=>{
    const studio=makeTestStudio(),api=buildApi(studio);
    const style=defaultStyle();style.palette.policy="strict";
    const project=createProject(studio.db,studio.clock,{name:"Edit",style});
    const other=createProject(studio.db,studio.clock,{name:"Other"});
    const plan=await createAssetPlan(studio,project.id,PlanBrief.parse({prompt:"jade",locale:"en"}),
      {summary:"Relic",assets:[{key:"jade",name:"Jade",profile:"prop",description:"A small relic"}]});
    const slot=plan.plan.slots[0]!;
    const engine=lockedEngine(slot.engine!,slot.spec)!;
    const base="/api/v1/projects/"+project.id;
    const mock=spyOn(engine,"prepare").mockImplementation(async()=>{
      return {drawing:{type:"art/1",ops:[
        {op:"rect",x:8,y:7,w:14,h:18,color:"#14141c"},
        {op:"rect",x:13,y:5,w:6,h:7,color:"#ffd600"},
        {op:"ellipse",x:10,y:10,w:10,h:11,color:"#f4f1e8"},
      ]},draftsReviewed:1};
    });
    const {job}=requestPlanRun(studio,project.id,{planId:plan.planId,digest:plan.plan.digest,slotIds:[slot.id]},"one-relic");
    try{
      await studio.runner().runOnce();
      const a=workspaceSummary(studio.db,project.id,{}).variants[0]!.artifact!;
      const url=base+"/assets/"+a.assetId;
      const endpoint=url+"/revision-imports";
      const count=()=>studio.db.get<{n:number}>("SELECT COUNT(*) AS n FROM asset_revisions WHERE asset_id=:a",{a:a.assetId})!.n;
      const send=(png:string,path=endpoint,headers={})=>api.inject({method:"POST",url:path,headers,payload:{png,sourceRevisionId:a.revisionId}});
      const image=(background:string)=>sharp({create:{width:a.width,height:a.height,channels:4,background}}).png().toBuffer().then(b=>b.toString("base64"));
      const valid=await image("#ffd600");
      const before=count();
      expect((await api.inject(endpoint+"?sourceRevisionId="+a.revisionId)).json().sha256).toBe(a.sha256);
      for(const reply of [
        await send("A".repeat(20)),await send("A".repeat(950004)),await send(await image("#ab1212")),
        await send(valid,endpoint.replace(project.id,other.id)),await send(valid,endpoint,{"x-pixelforge-public-proxy":"1"}),
        await send(Buffer.from(await studio.blobs.read(a.sha256)).toString("base64"))
      ]) expect(reply.statusCode).toBeGreaterThanOrEqual(400);
      expect(count()).toBe(before);
      const projectUrl=url+"/pixel-project";
      const source={sourceRevisionId:a.revisionId,sha256:a.sha256};
      const query="?"+new URLSearchParams(source);
      const read=(path=projectUrl,headers={})=>api.inject({method:"GET",url:path+query,headers});
      const cell=Buffer.alloc(a.width*a.height*4,123).toString("base64");
      const layer={name:"Outline",visible:true,opacity:65,cells:[cell,cell]};
      const book={v:1,w:a.width,h:a.height,layer:1,frame:1,fps:12,durations:[85,140],
        layers:[layer,{...layer,name:"Glow",visible:false}]};
      const write=(patch={},path=projectUrl,headers={})=>api.inject({method:"POST",url:path,headers,
        payload:{...source,expectedVersion:0,document:JSON.stringify(book),...patch}});
      const cross=projectUrl.replace(project.id,other.id);
      const proxy={"x-pixelforge-public-proxy":"1"};
      expect((await read()).json()).toEqual({version:0,document:null});
      for(const reply of [await read(cross),await read(projectUrl,proxy),await write({},cross),await write({},projectUrl,proxy),
        await write({sha256:"0".repeat(64)}),await write({frame:1}),await write({document:"{}"}),
        await write({document:JSON.stringify({...book,w:a.width+1})}),
        await write({document:JSON.stringify({...book,layers:[layer,{...layer,cells:["!","!"]}]})})]){
        expect(reply.statusCode).toBeGreaterThanOrEqual(400);
        expect(reply.statusCode).toBeLessThan(500);
      }
      const attempts=await Promise.all([write(),write()]);
      expect(attempts.filter(r=>r.statusCode===200)).toHaveLength(1);
      expect(attempts.find(r=>r.statusCode!==200)?.json().code).toBe("revision_conflict");
      const stored=(await read()).json();
      expect(stored.version).toBe(1);
      expect(JSON.parse(stored.document)).toEqual(book);
      expect((await write({expectedVersion:1,document:JSON.stringify({...book,fps:15})})).json().version).toBe(2);
      expect(JSON.parse((await read()).json().document).fps).toBe(15);
      // Read through a fresh API instance and SQLite connection with no session state.
      const reopened=openStudio({config:studio.config,clock:studio.clock});
      const secondApi=buildApi(reopened);
      try{
        const reply=await secondApi.inject(projectUrl+query);
        expect(reply.statusCode).toBe(200);
        expect(reply.headers["cache-control"]).toContain("no-store");
        expect(JSON.parse(reply.json().document)).toEqual({...book,fps:15});
      }finally{await secondApi.close();reopened.db.close()}
      expect((await write({expectedVersion:1})).json().code).toBe("revision_conflict");
      expect((await read()).json().version).toBe(2);
      expect(count()).toBe(before);
      // Simulate an atlas in the isolated fixture, then restore the still for candidate checks.
      const where={p:project.id,r:a.revisionId};
      const output=studio.db.get<{output_json:string}>("SELECT output_json FROM asset_plan_outputs WHERE project_id=:p AND revision_id=:r",where)!.output_json;
      const setOutput=(value:string)=>studio.db.run("UPDATE asset_plan_outputs SET output_json=:value WHERE project_id=:p AND revision_id=:r",{...where,value});
      const rects=[[0,0,2,2],[2,0,2,2],[4,0,3,2]];
      setOutput(JSON.stringify({...JSON.parse(output),preview:{kind:"animation",frames:rects.map(rect=>({rect}))}}));
      try{
        const tile=Buffer.alloc(16,210).toString("base64");
        const timeline={...book,w:2,h:2,layer:0,layers:[{...layer,cells:[tile,tile]}]};
        const result=await write({expectedVersion:2,frame:1,document:JSON.stringify(timeline)});
        expect(result.json().version).toBe(3);
        const openFrame=async(i:number)=>(await api.inject(projectUrl+query+"&frame="+i)).json();
        expect(JSON.parse((await openFrame(0)).document)).toEqual(timeline);
        expect((await openFrame(2)).document).toBeNull();
        expect(JSON.parse((await read()).json().document).fps).toBe(15);
      }finally{setOutput(output)}
      const saved=await send(valid);
      expect(saved.statusCode).toBe(201);
      expect(count()).toBe(before+1);
      const current=()=>workspaceSummary(studio.db,project.id,{}).variants[0]!.artifact!.revisionId;
      expect(current()).toBe(a.revisionId);
      const revisionId=saved.json().id;
      const adopt=()=>api.inject({method:"POST",url:url+"/reviews",payload:{revisionId,decision:"approve",expectedActiveRevisionId:a.revisionId,reason:null}});
      const replies=await Promise.all([adopt(),adopt()]);
      expect(replies.filter(r=>r.statusCode<300)).toHaveLength(1);
      expect(current()).toBe(revisionId);
      expect((await read()).json().code).toBe("revision_conflict");
      expect((await write({expectedVersion:2})).json().code).toBe("revision_conflict");
      expect((await send(valid)).statusCode).toBeGreaterThanOrEqual(400);
      expect(count()).toBe(before+1);
      const active=workspaceSummary(studio.db,project.id,{}).variants[0]!.artifact!;
      const gold=Buffer.alloc(a.width*a.height*4);
      gold.set([255,214,0,255]);
      const clear=Buffer.alloc(gold.length).toString("base64");
      const opaque=gold.toString("base64");
      const moved=Buffer.alloc(gold.length);
      moved.set([255,214,0,255],4);
      const drawing={...book,layers:[{...layer,opacity:100,cells:[opaque,clear]},
        {...layer,opacity:100,name:"Spark",cells:[clear,moved.toString("base64")]}]};
      const animationUrl=url+"/pixel-candidates";
      const submit=(doc=drawing,expectedVersion=3,path=animationUrl,headers={})=>api.inject({
        method:"POST",url:path,headers,payload:{sourceRevisionId:active.revisionId,sha256:active.sha256,
          expectedVersion,document:JSON.stringify(doc)}
      });
      const library=()=>searchLibrary(studio.db,project.id,LibrarySearch.parse({motion:"animated"})).assets;
      for(const denied of [await submit(drawing,2),await submit(drawing,3,animationUrl,proxy),
        await submit(drawing,3,animationUrl.replace(project.id,other.id)),
        await submit({...drawing,layers:[drawing.layers[0]!,{...layer,cells:[clear,cell]}]}),
        await submit({...drawing,layers:drawing.layers.map(l=>({...l,visible:false}))})]){
        expect(denied.statusCode).toBeGreaterThanOrEqual(400);
        expect(denied.statusCode).toBeLessThan(500);
      }
      expect(count()).toBe(before+1);
      const result=await submit();
      expect(result.statusCode).toBe(201);
      const animation=result.json();
      expect(current()).toBe(revisionId);
      expect(library()).toHaveLength(0);
      const approveAnimation=()=>api.inject({method:"POST",url:url+"/reviews",payload:{revisionId:animation.id,
        decision:"approve",expectedActiveRevisionId:revisionId,reason:null}});
      expect((await approveAnimation()).statusCode).toBe(200);
      expect((await approveAnimation()).statusCode).toBeGreaterThanOrEqual(400);
      const adopted=workspaceSummary(studio.db,project.id,{}).variants[0]!.artifact!;
      expect(adopted.revisionId).toBe(animation.id);
      expect(adopted.width).toBe(a.width*2);
      expect(adopted.height).toBe(a.height);
      expect(adopted.preview?.frames.map(f=>f.durationMs)).toEqual([85,140]);
      expect(library()[0]).toMatchObject({revisionId:animation.id,form:"clip",coverFileId:adopted.fileId,
        coverAnimationFileId:adopted.metadataFileId,coverFrame:{rect:[0,0,a.width,a.height]}});
      const meta=(await api.inject(base+"/media/"+adopted.metadataFileId)).json();
      expect(meta.preview).toEqual(adopted.preview);
      const atlas=await sharp(await studio.blobs.read(adopted.sha256)).raw().toBuffer();
      expect(atlas.subarray(0,4)).toEqual(gold.subarray(0,4));
      expect(atlas.subarray(a.width*4,a.width*4+8)).toEqual(moved.subarray(0,8));
      const projectQuery=new URLSearchParams({sourceRevisionId:adopted.revisionId,sha256:adopted.sha256,frame:"1"});
      const reopenedBook=(await api.inject(projectUrl+"?"+projectQuery)).json();
      expect(JSON.parse(reopenedBook.document)).toEqual(drawing);
      expect(reopenedBook.version).toBe(animation.version);
      const next=await api.inject({method:"POST",url:animationUrl,payload:{sourceRevisionId:adopted.revisionId,
        sha256:adopted.sha256,frame:1,expectedVersion:animation.version,document:JSON.stringify({...drawing,durations:[110,160]})}});
      expect(next.statusCode).toBe(201);
    }finally{mock.mockRestore();await api.close();studio.cleanup()}
});

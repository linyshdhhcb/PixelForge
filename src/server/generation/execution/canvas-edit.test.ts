import { expect, spyOn, test } from "bun:test";
import { defaultStyle } from "@/domain/style-presets";

import sharp from "sharp";
import { PlanBrief } from "@/contracts/asset-plan";
import { createProject } from "../../catalog/catalog";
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
      expect((await send(valid)).statusCode).toBeGreaterThanOrEqual(400);
      expect(count()).toBe(before+1);
    }finally{mock.mockRestore();await api.close();studio.cleanup()}
});

import { expect, spyOn, test } from "bun:test";
import { join } from "node:path";
import { utimesSync, writeFileSync } from "node:fs";
import sharp from "sharp";
import { PlanBrief } from "@/contracts/asset-plan";
import { createProject } from "../../catalog/catalog";
import { makeTestStudio } from "../../testing";
import { buildApi } from "../../api";
import { createAssetPlan, requestPlanRun } from "../planning/asset-harness";
import { lockedEngine } from "../engines/registry";
import { previewReporter } from "../agent-replies";
import { publishPreview } from "../canvas-preview";
import { workspaceSummary } from "../../project-workspace/workspace-summary";

test("only the active attempt exposes a private immutable preview without changing production",async()=>{
  const previous=process.env.PIXELFORGE_CANVAS_PREVIEWS;
  async function run(mode:string){
    process.env.PIXELFORGE_CANVAS_PREVIEWS=mode==="off"?"0":"1";
    const studio=makeTestStudio(),api=buildApi(studio);
    const root=studio.config.paths.dataDir;
    const project=createProject(studio.db,studio.clock,{name:"Preview"});
    const other=createProject(studio.db,studio.clock,{name:"Other"});
    const plan=await createAssetPlan(studio,project.id,PlanBrief.parse({prompt:"jade",locale:"en"}),
      {summary:"Relic",assets:[{key:"jade",name:"Jade",profile:"prop",description:"A small relic"}]});
    const slot=plan.plan.slots[0]!;
    const engine=lockedEngine(slot.engine!,slot.spec)!;
    const base="/api/v1/projects/"+project.id+"/generation";
    const png=await sharp({create:{width:32,height:32,channels:4,background:"red"}}).png().toBuffer();
    let path="",calls=0,failed:unknown;
    const mock=spyOn(engine,"prepare").mockImplementation(async()=>{
      calls++;
      try {
        if(mode==="disk")writeFileSync(join(root,"canvas-previews"),"blocked");
        const ref=async()=> (await api.inject(base+"/workspace-summary")).json().previewRef;
        const publish=previewReporter()!;
        expect(await ref()).toBeUndefined();
        publishPreview(root,{projectId:project.id,jobId:job.id,attemptId:"stale",slotId:slot.id},png);
        expect(await ref()).toBeUndefined();
        publish(png);
        const frame=await ref();
        if(mode==="on"){
          expect(frame.jobId).toBe(job.id);
          expect(frame.slotId).toBe(slot.id);
          path=base+"/previews/"+frame.previewId;
          publish(await sharp(png).negate().png().toBuffer());
          expect((await api.inject(path)).rawPayload.equals(png)).toBe(true);
          expect((await ref()).previewId).toBe(frame.previewId);
          for(const url of [path.replace(project.id,other.id),base+"/previews/"+"0".repeat(64)])
            expect((await api.inject(url)).statusCode).toBe(404);
          expect((await api.inject({url:path,headers:{"x-pixelforge-public-proxy":"1"}})).statusCode).toBe(404);
          studio.db.run("UPDATE jobs SET cancel_requested_at=created_at WHERE id=:id",{id:job.id});
          expect((await api.inject(path)).statusCode).toBe(404);
          studio.db.run("UPDATE jobs SET cancel_requested_at=NULL WHERE id=:id",{id:job.id});
          const file=join(root,"canvas-previews",frame.previewId+".png");
          utimesSync(file,1,1);
          expect((await api.inject(path)).statusCode).toBe(404);
          utimesSync(file,new Date(),new Date());
        } else expect(frame).toBeUndefined();
      } catch(e){failed=e}
      return {drawing:{type:"art/1",ops:[
        {op:"rect",x:8,y:7,w:14,h:18,color:"#254360"},
        {op:"rect",x:13,y:5,w:6,h:7,color:"#d5a84d"},
        {op:"ellipse",x:10,y:10,w:10,h:11,color:"#91d6cf"},
      ]},draftsReviewed:1};
    });
    const {job}=requestPlanRun(studio,project.id,{planId:plan.planId,digest:plan.plan.digest,slotIds:[slot.id]},"one-relic");
    try{
      await studio.runner().runOnce();
      if(failed)throw failed;
      expect(calls).toBe(1);
      if(path)expect((await api.inject(path)).statusCode).toBe(404);
      const output=workspaceSummary(studio.db,project.id,{}).variants[0]!.artifact!;
      expect(output.sha256).toHaveLength(64);
      return output.sha256;
    }finally{mock.mockRestore();await api.close();studio.cleanup()}
  }
  try{
    const baseline=await run("off");
    expect(await run("on")).toBe(baseline);
    expect(await run("disk")).toBe(baseline);
  }finally{
    if(previous===undefined)delete process.env.PIXELFORGE_CANVAS_PREVIEWS;
    else process.env.PIXELFORGE_CANVAS_PREVIEWS=previous;
  }
});

import {test,expect} from "bun:test";
import {makeTestStudio} from "../../testing";
import {buildApi} from "../../api";
import {lookupAssetPlan} from "./asset-harness";

test("four-direction launch pins the reviewed engine, queues one batch and respects the local boundary",async()=>{
 const studio=makeTestStudio(),api=buildApi(studio);
 const old=process.env.PIXELFORGE_VISUAL_REVIEW_CODEX_PATH;
 try{
  process.env.PIXELFORGE_VISUAL_REVIEW_CODEX_PATH=process.execPath;
  const payload={name:"Turn review",pixelEnginePreference:"pixelbolt",autoGenerate:true,
    brief:{prompt:"silver knight",locale:"en",characterPreset:"idle-four"}};
  const submit=(body:object,proxy=false)=>api.inject({url:"/api/v1/projects/launch",method:"POST",payload:body,
    headers:{"idempotency-key":crypto.randomUUID(),...(proxy&&{"x-pixelforge-public-proxy":"1"})}});
  expect((await submit(payload,true)).statusCode).toBeGreaterThanOrEqual(400);
  expect((await submit({...payload,pixelEnginePreference:"aseprite"})).statusCode).toBe(400);
  const response=await submit(payload);
  expect(response.statusCode).toBe(201);
  const {project,creationId}=response.json();
  await studio.runner().runOnce();
  expect(studio.queue.get(creationId)?.state).toBe("succeeded");
  const job=studio.db.get<{request_json:string}>("SELECT request_json FROM jobs WHERE project_id=:p AND id<>:id",{p:project.id,id:creationId});
  const request=JSON.parse(job!.request_json);
  expect(request.modelRuns).toBe(8);
  const {plan}=lookupAssetPlan(studio.db,project.id,request.planId);
  expect(plan.slots.map(slot=>slot.spec.character?.role)).toEqual(["identity","view","view","view"]);
  expect(plan.slots[0]!.spec.character?.turns).toEqual(["E","N","W"]);
  const eight=await submit({...payload,brief:{...payload.brief,characterPreset:"idle-eight"}});
  expect(eight.statusCode).toBe(201);
  const eightBudget=JSON.parse(studio.queue.get(eight.json().creationId)!.request_json).brief.budget;
  expect(eightBudget.maxVariants).toBe(8);
  expect(eightBudget.maxModelRuns).toBe(12);
  const combat=await submit({...payload,brief:{...payload.brief,characterPreset:"combat-four"}});
  expect(combat.statusCode).toBe(201);
  const queued=studio.queue.get(combat.json().creationId)!;
  const budget=JSON.parse(queued.request_json).brief.budget;
  expect(budget.maxModelRuns).toBe(16);
  expect(budget.maxVariants).toBe(12);
 }finally{
  if(old===undefined)delete process.env.PIXELFORGE_VISUAL_REVIEW_CODEX_PATH;
  else process.env.PIXELFORGE_VISUAL_REVIEW_CODEX_PATH=old;
  await api.close();studio.cleanup();
 }
});

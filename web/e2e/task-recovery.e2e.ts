import { expect, test } from "@playwright/test";
import { fixtureSummary, mockStudioApi, recentProject } from "./studio-fixture";

test.use({video:"on"});
test("U04 恢复只查询原批次，未知费用需键盘确认",async({page},info)=>{
  test.setTimeout(180000);
  await mockStudioApi(page);
  const id="bat_recovery";
  const url="/studio/projects/"+recentProject.id+"/production?batchId="+id;
  let state="";
  const writes:string[]=[], reads:string[]=[];
  page.on("request",r=>{
    if(r.method()==="POST" && r.url().includes("/api/v1/projects/")) writes.push(new URL(r.url()).pathname);
  });
  await page.route("**/generation/workspace-summary?*",route=>{
    const scope=new URL(route.request().url()).searchParams.get("batchId");
    if(scope!==id) return route.fallback();
    reads.push(state);
    if(state==="offline") return route.abort("failed");
    if(state==="denied") return route.fulfill({status:403,json:{code:"forbidden"}});
    const running=state==="running";
    const error=running?null:{code:state};
    return route.fulfill({json:fixtureSummary(recentProject,{
      running, next:"production",totals:{planned:2,generated:1,passed:0,pending:1,failed:running?0:1},
      batch:{id,state:running?"running":"blocked",createdAt:recentProject.lastActivityAt,traceId:"1".repeat(32),
        error,reservedModelRuns:2,reservedBytes:8192,chunkCount:2,retryableJobIds:state==="legacy"?undefined:running?[]:["job_failed"],
        chargeRisk:state==="submission_uncertain"?[{job_id:"job_failed",part_key:"remote"}]:[]},
      jobs:[{id:"job_done",ordinal:0,state:"succeeded",stage:"publish",error:null},
        {id:"job_failed",ordinal:1,state:running?"running":"failed",stage:state==="review_interrupted"?"process":"submit",error}]
    })});
  });
  const resume=page.getByRole("button",{name:"恢复生产",exact:true});
  for(const scenario of ["running","partial","offline","review_interrupted","provider_balance","submission_uncertain","denied"]){
    state=scenario;
    await page.emulateMedia({colorScheme:state==="partial"?"light":"dark"});
    const unavailable=state==="offline"||state==="denied";
    const marker=unavailable?page.getByRole("button",{name:"重新读取"}):page.getByText("批次 · "+id,{exact:true});
    await page.goto(url);
    await expect(marker).toBeVisible();
    for(const action of ["reload","back"]){
      const before=reads.length;
      if(action==="reload") await page.reload();
      else {await page.goto("/");await page.goBack();}
      await expect(marker).toBeVisible();
      await expect.poll(()=>reads.length).toBeGreaterThan(before);
      await expect(resume).toHaveCount(unavailable||state==="running"?0:1);
      if(state==="denied") await expect(page.getByRole("alert").filter({hasText:"无权读取此任务"})).toBeVisible();
      expect(writes).toEqual([]);
    }
    if(state==="partial") await page.screenshot({path:info.outputPath("light.png"),scale:"css"});
    if(state==="submission_uncertain"){
      await page.screenshot({path:info.outputPath("recovery.png"),scale:"css"});
      const dialog=page.waitForEvent("dialog");
      await resume.focus();
      const key=page.keyboard.press("Enter");
      const prompt=await dialog;
      expect(prompt.message()).toContain("计费");
      await prompt.dismiss();await key;
      expect(writes).toEqual([]);
    }
    if(state==="partial"){
      const route="**/batches/"+id+"/retry";
      await page.route(route,r=>r.fulfill({json:{}}));
      const post=page.waitForRequest(route);
      await resume.click();
      expect((await post).postDataJSON().jobIds).toEqual(["job_failed"]);
      expect(writes.splice(0)).toHaveLength(1);
    }
  }
  state="legacy";
  await page.goto(url+"&runId=job_missing");
  await expect(page.getByRole("alert").filter({hasText:"找不到原任务"})).toBeVisible();
  await expect(resume).toHaveCount(0);
  await page.goto(url+"&runId=job_failed");
  const retry=page.waitForRequest("**/batches/"+id+"/retry");
  await resume.click();
  expect((await retry).postDataJSON().jobIds).toEqual(["job_failed"]);
  await info.attach("reads",{body:JSON.stringify(reads),contentType:"application/json"});
});
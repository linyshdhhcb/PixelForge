import { expect, test } from "@playwright/test";
import { createdProjectId, mockStudioApi } from "./studio-fixture";
import { canvasEnabled, canvasLink, documentKey } from "../features/project-workspace/agent/canvas/policy";

test("P01 切换布局不改变任务作用域，项目和修订隔离", () => {
  const params = new URLSearchParams("batchId=b1&slotId=item%2F1&revisionId=r1");
  expect(canvasEnabled(params)).toBe(false);
  const next = new URL(canvasLink("/agent",params,true),"http://localhost");
  expect(canvasEnabled(next.searchParams)).toBe(true);
  expect(canvasLink("/agent",next.searchParams,false)).toBe("/agent?"+params+"&workbench=classic");
  expect(canvasEnabled(new URLSearchParams("workbench=classic"),true)).toBe(false);
  const a = {assetId:"a",revisionId:"r"};
  expect(documentKey("p",a)).not.toBe(documentKey("q",a));
  expect(documentKey("p",a)).not.toBe(documentKey("p",{...a,revisionId:"s"}));
});

test("P01 原工作台、范围、生产和素材库可直达，刷新不发单", async ({page}) => {
  await mockStudioApi(page);
  const orders: string[] = [];
  page.on("request", r => {
    if (r.method() === "POST" && /release\/intake|revision-plans|asset-runs|style\/references/.test(r.url())) orders.push(r.url());
  });
  const root = "/studio/projects/"+createdProjectId;
  for (const url of [root+"/agent?workbench=classic",root+"/scope?view=inventory",root+"/production?view=canvas","/library?project="+createdProjectId]) {
    await page.goto(url);
    if (url.includes("agent") || url.includes("inventory")) await expect(page.locator("#aw-title")).toBeVisible();
    else await expect(page.locator("main").first()).toBeVisible();
    await expect(page.getByText("404",{exact:true})).toHaveCount(0);
  }
  await page.goto(root+"/agent?workbench=classic");
  await page.reload();
  await expect(page.locator("#aw-title")).toBeVisible();
  expect(orders).toEqual([]);
});

import { fixtureSummary, plan, recentProject } from "./studio-fixture";
import { encode } from "fast-png";
import type { Page } from "@playwright/test";

async function canvasFixture(page:Page, count:number){
  await mockStudioApi(page);
  const project = {...recentProject,id:createdProjectId};
  const base="/api/v1/projects/"+project.id;
  const variants=Array.from({length:count},(_,i)=>{
    const slot=plan.slots[0]!;
    const name="Palette "+i;
    return {id:"item/"+i,planId:"plan_canvas",slot:{...slot,id:"id"+i,spec:{...slot.spec,name}},
      runId:"job_canvas",automatic:false,status:"passed" as const,
      artifact:{assetId:"asset_"+i,revisionId:"rev_"+i,fileId:"file_"+i,sha256:"a".repeat(64),bytes:200,width:16,height:16,title:name},
      originalRevisionId:"rev_"+i,hasCandidate:false,error:null};
  });
  const data=fixtureSummary(project,{variants,totals:{planned:count,generated:count,passed:count,pending:0,failed:0}});
  await page.route("**"+base+"/generation/workspace-activity**",route=>route.fulfill({
    contentType:"text/event-stream",body:"retry: 5000\ndata: "+JSON.stringify(data)+"\n\n"}));
  await page.route("**"+base+"/media/file_*",route=>route.fulfill({contentType:"image/png",
    body:Buffer.from(encode({width:16,height:16,channels:3,data:Uint8Array.from({length:768},(_,i)=>[246,112,156][i%3]!)}))}));
  await page.goto("/studio/projects/"+project.id+"/agent?workbench=canvas");
  await expect(page.locator(".pf-v2")).toBeVisible();
}

test("P02 空项目显示真实空态，经典布局可回退",async({page})=>{
  await canvasFixture(page,0);
  await expect(page.locator(".v2-empty")).toBeVisible();
  await page.locator(".pf-v2 > header a").click();
  await expect(page.locator("#aw-title")).toBeVisible();
});

test("P02 大列表按需显示，缩放独立，主题可切换",async({page},info)=>{
  await canvasFixture(page,200);
  const thumbs=page.locator(".v2-dock button[aria-pressed]");
  await expect(thumbs).toHaveCount(5);
  await page.locator(".v2-scale button").last().click();
  for(let i=0;i<20;i++){
    const n=(i+1)%2;
    await thumbs.nth(n).click();
    await expect(page.locator(".v2-art img").last()).toHaveAttribute("src",new RegExp("file_"+n+"$"));
    await expect(page.locator(".v2-scale")).toContainText(n?"100%":"125%");
  }
  await page.locator(".v2-theme").click();
  await expect(page.locator(".pf-v2")).toHaveAttribute("data-dark","true");
  await page.screenshot({scale:"css",path:info.outputPath("dark.png")});
  await page.locator(".v2-theme").click();
  await page.screenshot({scale:"css",path:info.outputPath("light.png")});
  const dock = await page.locator(".v2-dock").boundingBox();
  const scale = await page.locator(".v2-scale").boundingBox();
  expect(dock!.x+dock!.width).toBeLessThan(scale!.x);
  await page.locator(".v2-dock button").last().click();
  await expect(page.locator(".v2-sheet button[aria-pressed]")).toHaveCount(12);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

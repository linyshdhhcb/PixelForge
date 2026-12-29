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

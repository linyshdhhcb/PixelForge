import { expect, test } from "@playwright/test";
import { defaultStyle } from "../../src/domain/style-presets";
import { fixtureSummary, mockStudioApi, recentProject } from "./studio-fixture";

test("风格锁定支持键盘、触控、保存和解锁", async ({page, isMobile}, info) => {
  await mockStudioApi(page);
  let id = "sty_browser", number = 1;
  const payload = defaultStyle();
  const revisions = new Map([[id, { id, number, payload: structuredClone(payload) }]]);
  await page.route("**/generation/workspace-summary?*", route => {
    const summary = fixtureSummary(recentProject);
    summary.project.activeStyleRevisionId = id;
    return route.fulfill({json:summary});
  });
  await page.route("**/style/sty_*", route => {
    const key = new URL(route.request().url()).pathname.split("/").pop()!;
    return route.fulfill({ json: { style: revisions.get(key) } });
  });
  await page.route("**/style/locks", route => {
    const data = route.request().postDataJSON();
    expect(data.expectedActiveStyleRevisionId).toBe(id);
    expect(route.request().method()).toBe("PUT");
    payload.locks = data.locks;
    id = "sty_" + (++number);
    revisions.set(id, { id, number, payload: structuredClone(payload) });
    return route.fulfill({json:{style:{id,number,payload}}});
  });
  await page.goto("/studio/projects/" + recentProject.id + "/style");
  const group = page.getByRole("group", {name:/风格锁定/});
  const palette = group.getByRole("checkbox",{name:"色板"});
  const save = page.getByRole("button",{name:"保存锁定规则"});
  await expect(palette).toBeEnabled();
  const art = page.locator(".pw-reference img");
  await expect.poll(() => art.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0),
    { timeout: 15000 }).toBe(true);
  await page.screenshot({path:info.outputPath("style-top.png"),scale:"css"});
  if (isMobile) await group.getByText("色板",{exact:true}).tap();
  else { await palette.focus(); await page.keyboard.press("Space"); }
  await expect(palette).toBeChecked();
  await group.getByRole("checkbox",{name:"光照"}).check();
  await expect(save).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator(".pw-rule-locks").screenshot({path:info.outputPath("locks.png"),scale:"css"});
  await save.click();
  await expect(page).toHaveURL(/styleId=sty_2/);
  await expect(group).toHaveCount(1);
  await expect(save).toHaveCount(0);
  await expect(palette).toBeChecked();
  await page.reload();
  await expect(palette).toBeChecked();
  await page.getByRole("button",{name:"编辑风格"}).click();
  await expect(page.locator("[name=palette-policy]")).toBeDisabled();
  await expect(page.locator("[name=lighting-notes]")).toBeDisabled();
  await expect(page.locator("[name=outline]")).toBeEnabled();
  await page.getByRole("button",{name:"取消",exact:true}).click();
  await palette.uncheck();
  await save.click();
  await expect(page).toHaveURL(/styleId=sty_3/);
  await expect(group).toHaveCount(1);
  await expect(save).toHaveCount(0);
  await expect(palette).not.toBeChecked();
  expect(payload.locks).toEqual(["lighting"]);
});

import {plan} from "./studio-fixture";
test("工作流草稿可撤销，确认前不执行",async({page},info)=>{
  await mockStudioApi(page);
  const project=recentProject;
  await page.route("**/generation/workspace-summary?*",route=>route.fulfill({json:fixtureSummary(project,
    {plan:{planId:"apn_test",plan,locale:"zh-CN"}})}));
  let count=0;
  await page.route("**/generation/workflow-runs",route=>{
    count++;
    expect(route.request().postDataJSON().extra).toEqual([plan.slots[1]!.id]);
    return route.fulfill({json:{jobId:"job_test"}});
  });
  await page.goto("/studio/projects/"+project.id+"/style");
  const box=page.locator(".pw-workflow");
  await box.locator("summary").click();
  const check=box.getByRole("checkbox");
  await check.focus();await page.keyboard.press("Space");
  await expect(box.locator("li")).toHaveCount(2);
  await box.getByText("撤销依赖修改").click();
  await expect(check).not.toBeChecked();
  await check.check();
  expect(count).toBe(0);
  await box.screenshot({path:info.outputPath("workflow.png")});
  await box.getByText("确认执行子图").click();
  await expect(box.locator("output")).toContainText("job_test");
  expect(count).toBe(1);
});

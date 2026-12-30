import { expect, test } from "@playwright/test";
import { mockStudioApi } from "./studio-fixture";

test("创建红色道具时网络中断，保留输入且不自动追加生成", async ({page}, info) => {
  await mockStudioApi(page, { ready: false });
  const text = "一个红色旅行箱，正面金色搭扣";
  const writes: string[] = [];
  await page.route("**/api/v1/projects/launch", async route => {
    writes.push(route.request().postDataJSON().brief.prompt);
    await route.abort("failed");
  });
  await page.goto("/");
  const prompt = page.getByRole("textbox", {name:"描述你的游戏素材需求"});
  await prompt.fill(text);
  await prompt.press("Enter");
  await expect(page.locator(".pf-brief-status[role=alert]")).toBeVisible();
  await expect(prompt).toBeEnabled();
  await expect(prompt).toHaveValue(text);
  await page.screenshot({path:info.outputPath("ux-disconnect.png"),scale:"css"});
  expect(writes).toEqual([text]);
});

test("生成摘要与按钮、回车的实际请求一致，缺能力时禁用角色预设", async ({ page }, info) => {
  test.slow();
  await mockStudioApi(page, {ready:false});
  await page.route("**/api/v1/generation/capabilities", route => route.fulfill({json:{voxel:true}}));
  await page.route("**/api/v1/settings", route => route.fulfill({json:{
    chat:{modelId:"fixture"}, characterReviewAvailable:true,
  }}));
  const payloads: Array<{brief:Record<string,unknown>;autoGenerate:boolean}> = [];
  await page.route("**/api/v1/projects/launch", route => {
    payloads.push(route.request().postDataJSON());
    return route.fulfill({status:422,json:{code:"validation_failed"}});
  });
  await page.goto("/");
  const prompt = page.getByRole("textbox",{name:"描述你的游戏素材需求"});
  const summary = page.locator("#pf-launch-summary");
  const submit = page.locator(".pf-brief-submit");
  await page.getByRole("button", { name: "生成设置" }).click();
  const joint = page.getByRole("combobox",{name:/角色动画/});
  await expect(joint).toBeEnabled();
  await expect(submit).toBeDisabled();
  await submit.evaluate((node:HTMLButtonElement)=>node.click());
  await prompt.press("Enter");
  expect(payloads).toHaveLength(0);
  const review = page.getByRole("checkbox",{name:/先确认方案/});
  await review.check();
  await expect(summary).toContainText("先看方案");
  await expect(submit).toHaveAccessibleName(/先看方案/);
  await review.uncheck();
  for (const type of ["static","actor","voxel"]) {
    if (type==="actor") await joint.selectOption("combat-four");
    if (type==="voxel") {
      await page.getByRole("radio",{name:"3D 体素"}).check();
      await expect(page.getByText(/最多 32 层/)).toBeVisible();
      await page.locator("[name=voxelGrid]").selectOption("48");
      await expect(page.getByText(/最多 40 层/)).toBeVisible();
    }
    await prompt.fill(type==="actor"?"红羽骑士":"红色旅行箱");
    await expect(summary).toContainText(type==="actor"?"12 组动画":type==="voxel"?"1 件 3D 体素":"数量待规划");
    await expect(summary).toContainText("金额未知");
    await expect(submit).toHaveAccessibleName(/直接生成/);
    await page.screenshot({path:info.outputPath("u02-"+type+".png"),scale:"css"});
    for (const action of ["click","enter"]) {
      const before = payloads.length;
      const request = page.waitForRequest("**/api/v1/projects/launch");
      if (action==="click") await submit.evaluate((node:HTMLButtonElement)=>{node.click();node.click()});
      else await prompt.press("Enter");
      await request;
      await expect(submit).toBeEnabled();
      expect(payloads).toHaveLength(before+1);
      const payload = payloads[before];
      expect(payload.autoGenerate).toBe(true);
      expect(payload.brief.characterPreset).toBe(type==="actor"?"combat-four":undefined);
      expect(payload.brief.voxel).toEqual(type==="voxel"?{grid:48,cellPx:64}:undefined);
    }
  }
  await page.route("**/api/v1/settings",route=>route.fulfill({json:{characterReviewAvailable:false}}));
  await page.reload();
  await expect(page.getByRole("radio", { name: "3D 体素" })).toBeChecked();
  await page.getByRole("radio", { name: "2D 像素" }).check();
  await expect(joint).toHaveCount(0);
  await page.getByRole("button", { name: "生成设置" }).click();
  await page.locator(".pf-animation-help summary").click();
  await expect(page.getByRole("link",{name:"配置视觉复核"})).toHaveAttribute("href","/settings");
  expect(payloads).toHaveLength(6);
});

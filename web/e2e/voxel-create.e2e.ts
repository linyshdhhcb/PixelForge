import { expect, test, type Page } from "@playwright/test";
import { createdProjectId, mockStudioApi, plan, recentProject } from "./studio-fixture";

const prompt = "冰窟宝箱，平盖、蓝色晶石扣、深色底托";
const defaults = { grid: 32, cellPx: 64 };
const large = { grid: 48, cellPx: 128 };
const caps = "**/api/v1/generation/capabilities";

async function workspace(page: Page) {
  await mockStudioApi(page, { ready: false });
  await page.route(caps, route => route.fulfill({ json: { voxel: true } }));
  await page.route("**/api/v1/settings", route => route.fulfill({ json: {
    chat: { modelId: "fake" }, image: null, characterReviewAvailable: true,
  } }));
}

async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
}

test("体素创建隐藏二维引擎和角色预设，单件自动生成携带网格与单格尺寸", async ({ page, isMobile }, info) => {
  await workspace(page);
  await page.goto("/");
  const voxel = page.getByRole("radio", { name: "3D 体素" });
  if (isMobile) await voxel.tap();
  else await page.getByRole("radio", { name: "2D 像素" }).press("ArrowRight");
  await expect(voxel).toBeChecked();
  for (const name of ["生成方式", "角色动画", "像素引擎"]) await expect(page.getByRole("combobox", { name })).toHaveCount(0);
  await expect(page.getByText(/VOX、GLB 和八向图集/)).toBeVisible();
  const grid = page.getByRole("combobox", { name: "体素网格" });
  await expect(grid).toBeHidden();
  await page.getByRole("button", { name: "生成设置" }).click();
  const cell = page.getByRole("combobox", { name: "单格尺寸" });
  await expect(grid).toHaveValue("32");
  await expect(cell).toHaveValue("64");
  await grid.selectOption("48");
  await cell.selectOption("128");
  await page.getByRole("textbox", { name: "描述你的游戏素材需求" }).fill(prompt);
  await fits(page);
  await page.screenshot({ path: info.outputPath("voxel-home.png") });
  const sent = page.waitForRequest("**/api/v1/projects/launch");
  await page.getByRole("button", { name: "创建项目" }).click();
  const payload = (await sent).postDataJSON();
  expect(payload.brief).toEqual({ prompt, locale: "zh-CN", productionMode: "agent", voxel: large });
  expect(payload.autoGenerate).toBe(true);
  expect(payload).not.toHaveProperty("pixelEnginePreference");
});

test("manual planning submits the same voxel settings in English", async ({ page }, info) => {
  await workspace(page);
  await page.goto("/");
  await page.locator(".pf-language-select").selectOption("en");
  await page.getByRole("radio", { name: "3D voxel" }).check();
  await page.getByRole("textbox", { name: "Describe your game assets" }).fill("A wooden chest with brass hinges");
  await page.getByRole("button", { name: "Options" }).click();
  await page.getByRole("checkbox", { name: /Review plan first/ }).check();
  await expect(page.getByText(/an eight-view sprite sheet/)).toBeVisible();
  await fits(page);
  await page.screenshot({ path: info.outputPath("voxel-manual-en.png"), fullPage: true });
  const launch = page.waitForRequest("**/api/v1/projects/launch");
  const manual = page.waitForRequest("**/generation/asset-plans");
  await page.getByRole("button", { name: "Create project" }).click();
  const payload = (await launch).postDataJSON();
  expect(payload).toMatchObject({ autoGenerate: false, planFirst: true, brief: { voxel: defaults, locale: "en" } });
  expect((await manual).postDataJSON()).toEqual(payload.brief);
});

test("从二维项目追加体素时不沿用平面计划", async ({ page }) => {
  await workspace(page);
  await page.route("**/generation/workspace", route => route.fulfill({ json: {
    project: recentProject, plan: { planId: "plan_old", plan, prompt: "旧的平面素材" },
  } }));
  await page.route("**/release/intake", route => route.fulfill({ status: 202, json: { creationId: "job_creation" } }));
  await page.goto("/?project=" + recentProject.id);
  await page.getByRole("radio", { name: "3D 体素" }).check();
  await expect(page.getByText(/生成一个静态角色或物件/)).toBeVisible();
  await page.getByRole("textbox", { name: "描述你的游戏素材需求" }).fill(prompt);
  const intake = page.waitForRequest("**/release/intake");
  await page.getByRole("button", { name: "更新资产计划" }).click();
  expect((await intake).postDataJSON()).toEqual({ prompt, locale: "zh-CN", productionMode: "agent", voxel: defaults, autoGenerate: true });
});

test("工作台新增体素使用项目追加接口", async ({ page }, info) => {
  await workspace(page);
  await page.route("**/release/intake", route => route.fulfill({ status: 202, json: { creationId: "job_creation" } }));
  await page.goto("/studio/projects/" + createdProjectId + "/agent");
  await page.locator(".pf-studio-lab footer select").selectOption("0");
  await page.getByLabel("体素规格").selectOption("32");
  const field = page.getByRole("textbox", { name: "创作需求" });
  await field.fill(prompt);
  await fits(page);
  await page.screenshot({ path: info.outputPath("voxel-add.png") });
  const intake = page.waitForRequest("**/release/intake");
  await field.press("Enter");
  expect((await intake).postDataJSON()).toEqual({ prompt, locale: "zh-CN", productionMode: "agent", voxel: defaults, autoGenerate: true });
});

test("开关关闭或代理不允许时保留原二维提交路径", async ({ page }) => {
  await mockStudioApi(page, { ready: false });
  await page.route(caps, route => route.request().headers()["x-pixelforge-public-proxy"]
    ? route.fulfill({ status: 403, json: { code: "capability_missing" } })
    : route.fulfill({ json: { voxel: false } }));
  for (const proxy of [false, true]) {
    if (proxy) await page.setExtraHTTPHeaders({ "x-pixelforge-public-proxy": "1" });
    const response = page.waitForResponse(caps);
    await page.goto("/");
    expect((await response).status()).toBe(proxy ? 403 : 200);
    await expect(page.getByRole("radio", { name: "3D 体素" })).toHaveCount(0);
    await page.getByRole("button", { name: "生成设置" }).click();
    await expect(page.getByRole("combobox", { name: "像素引擎" })).toBeVisible();
  }
  await page.getByRole("textbox", { name: "描述你的游戏素材需求" }).fill("铜边宝箱");
  const launch = page.waitForRequest("**/api/v1/projects/launch");
  await page.getByRole("button", { name: "创建项目" }).click();
  expect((await launch).postDataJSON().brief).not.toHaveProperty("voxel");
});

test("重开体素计划时能力不可用，按钮和回车都不能误交二维订单", async ({ page }) => {
  await workspace(page);
  await page.route(caps,route=>route.fulfill({status:403,json:{code:"capability_missing"}}));
  const slot = plan.slots[0]!;
  await page.route("**/generation/workspace",route=>route.fulfill({json:{
    project:recentProject,plan:{planId:"previous",prompt,plan:{...plan,slots:[{...slot,
      spec:{...slot.spec,size:128,voxel:{grid:48},production:"voxel-static"}}]}},
  }}));
  const writes:string[] = [];
  page.on("request",req=>{
    if (req.method()==="POST" && /launch|intake|asset-plans/.test(req.url())) writes.push(req.url());
  });
  await page.goto("/?project="+recentProject.id);
  await expect(page.getByText(/尚未确认本地 3D/)).toBeVisible();
  const submit = page.locator(".pf-brief-submit");
  await expect(submit).toBeDisabled();
  await submit.evaluate((element:HTMLButtonElement)=>element.click());
  const input = page.getByRole("textbox",{name:"描述你的游戏素材需求"});
  await input.press("Enter");
  await expect(input).toHaveValue(prompt);
  await expect(page.locator("#pf-launch-summary")).toHaveCount(0);
  expect(writes).toEqual([]);
});

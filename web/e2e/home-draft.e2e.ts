import { expect, test, type Page } from "@playwright/test";
import { createdProjectId, mockStudioApi, recentProject } from "./studio-fixture";

const draftKey = "pixelforge:new-project:draft:v1";
const legacyKey = "pixelforge:new-project:brief";
const prompt = "黄铜锁扣的木箱，箱盖刻有星星";
const settings = "**/api/v1/settings";
const capabilities = "**/api/v1/generation/capabilities";
const launch = "**/api/v1/projects/launch";
const configured = { chat: { modelId: "fixture-chat" }, image: { modelId: "fixture-image" }, characterReviewAvailable: true };

async function options(page: Page) {
  const toggle = page.getByRole("button", { name: "生成设置" });
  await expect(toggle).toBeEnabled();
  if (await toggle.getAttribute("aria-expanded") === "false") await toggle.click();
}

test.beforeEach(async ({ page }) => {
  await mockStudioApi(page, { ready: false });
  await page.route(settings, route => route.fulfill({ json: configured }));
  await page.route(capabilities, route => route.fulfill({ json: { voxel: true } }));
});

test("配置模型后和刷新时保留体素规格及先确认方案，探测完成前不发单，成功后清稿", async ({ page }) => {
  let ready = false;
  const orders: unknown[] = [];
  await page.route(settings, route => route.fulfill({ json: ready ? configured : { chat: null, image: null } }));
  await page.route(launch, route => {
    orders.push(route.request().postDataJSON());
    return route.fallback();
  });
  await page.goto("/");
  const editor = page.locator(".pf-brief textarea");
  const voxel = page.getByRole("radio", { name: "3D 体素" });
  const review = page.getByRole("checkbox", { name: "先确认方案" });
  await editor.fill(prompt);
  await voxel.check();
  await options(page);
  await page.getByLabel("体素网格").selectOption("48");
  await page.getByLabel("单格尺寸").selectOption("128");
  await review.check();
  await page.getByRole("button", { name: "配置模型", exact: true }).click();
  await expect(page).toHaveURL(/\/settings$/);
  ready = true;
  const probe = Promise.withResolvers<void>();
  await page.route(capabilities, async route => {
    await probe.promise;
    await route.fulfill({ json: { voxel: true } });
  });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  try {
    await expect(editor).toBeEnabled();
    await expect(editor).toHaveValue(prompt);
    await expect(page.locator(".pf-brief-submit")).toBeDisabled();
    await editor.press("Enter");
  } finally {
    probe.resolve();
  }
  await expect(voxel).toBeChecked();
  await expect(page.locator("#pf-launch-summary")).toContainText("先看方案");
  await page.reload();
  await expect(voxel).toBeChecked();
  await options(page);
  await expect(review).toBeChecked();
  await expect(page.getByLabel("体素网格")).toHaveValue("48");
  await expect(page.getByLabel("单格尺寸")).toHaveValue("128");
  expect(orders).toEqual([]);
  await editor.press("Enter");
  await expect(page).toHaveURL(new RegExp(createdProjectId + "/scope"));
  expect(orders).toEqual([expect.objectContaining({
    autoGenerate: false, planFirst: true,
    brief: { prompt, locale: "zh-CN", productionMode: "agent", voxel: { grid: 48, cellPx: 128 } },
  })]);
  await page.goto("/");
  await expect(editor).toBeEnabled();
  await expect(editor).toHaveValue("");
  await expect(page.getByRole("radio", { name: "2D 像素" })).toBeChecked();
  await options(page);
  await expect(review).not.toBeChecked();
});

test("恢复的体素功能不可用时可以主动切回 2D，保留原文且不自动发单", async ({ page }) => {
  await page.goto("/");
  const editor = page.locator(".pf-brief textarea");
  await editor.fill(prompt);
  await page.getByRole("radio", { name: "3D 体素" }).check();
  await page.route(capabilities, route => route.fulfill({ json: { voxel: false } }));
  await page.reload();
  await expect(editor).toHaveValue(prompt);
  await expect(page.locator(".pf-brief-submit")).toBeDisabled();
  await page.getByRole("button", { name: "2D 像素" }).click();
  await expect(editor).toHaveValue(prompt);
  await expect(page.locator(".pf-brief-submit")).toBeEnabled();
  await expect(page).toHaveURL(/\/$/);
});

test("常规生成与显式引擎跨刷新保留，切换图像模式后拒绝提交也保留原值", async ({ page, isMobile }) => {
  const orders: unknown[] = [];
  await page.route(launch, route => {
    orders.push(route.request().postDataJSON());
    return route.fulfill({ status: 422, json: { code: "validation_failed" } });
  });
  await page.goto("/");
  const editor = page.locator(".pf-brief textarea");
  const engine = page.getByRole("combobox", { name: "像素引擎" });
  const mode = page.getByRole("combobox", { name: "生成方式" });
  const text = "制作一个 SVG 图标风格的箱子";
  await editor.fill(text);
  await page.getByRole("button", { name: "改用常规生成" }).click();
  await options(page);
  await expect(engine).toHaveText("自动选择");
  if (isMobile) await engine.tap();
  else await engine.click();
  const pixelbolt = page.getByRole("option", { name: "Pixelbolt" });
  if (isMobile) await pixelbolt.tap();
  else await pixelbolt.click();
  await expect(engine).toHaveText("Pixelbolt");
  await page.reload();
  await options(page);
  await expect(engine).toHaveText("Pixelbolt");
  await mode.selectOption("image");
  await page.reload();
  await options(page);
  await expect(mode).toHaveValue("image");
  await expect(editor).toHaveValue(text);
  await editor.press("Enter");
  await expect(page.locator(".pf-brief-status[data-error]")).toBeVisible();
  expect(orders).toEqual([expect.objectContaining({ brief: { prompt: text, locale: "zh-CN", productionMode: "image" } })]);
  expect(orders[0]).not.toHaveProperty("pixelEnginePreference");
  await page.reload();
  await options(page);
  await expect(mode).toHaveValue("image");
  await mode.selectOption("");
  await expect(engine).toHaveText("Pixelbolt");
  await editor.press("Enter");
  await expect(page.locator(".pf-brief-status[data-error]")).toBeVisible();
  expect(orders[1]).toMatchObject({ pixelEnginePreference: "pixelbolt" });
});

test("角色预设不可用时不会静默提交普通精灵，能力恢复后仍可按原预设生成", async ({ page }) => {
  const orders: unknown[] = [];
  let review = true;
  await page.route(settings, route => route.fulfill({ json: { ...configured, characterReviewAvailable: review } }));
  await page.route(launch, route => {
    orders.push(route.request().postDataJSON());
    return route.fallback();
  });
  await page.goto("/");
  const editor = page.locator(".pf-brief textarea");
  const character = page.getByRole("combobox", { name: "角色动画" });
  await editor.fill("手持木杖的红袍法师");
  await options(page);
  await character.selectOption("idle-eight");
  await expect(character).toHaveValue("idle-eight");
  review = false;
  await page.reload();
  await expect(editor).toHaveValue("手持木杖的红袍法师");
  await expect(page.locator(".pf-brief-submit")).toBeDisabled();
  await editor.press("Enter");
  review = true;
  await page.reload();
  await options(page);
  await expect(character).toHaveValue("idle-eight");
  await expect(page.locator(".pf-brief-submit")).toBeEnabled();
  expect(orders).toEqual([]);
  await editor.press("Enter");
  await expect.poll(() => orders.length).toBe(1);
  expect(orders[0]).toMatchObject({ pixelEnginePreference: "pixelbolt", brief: { characterPreset: "idle-eight" } });
});

test("旧版纯文本草稿可恢复，临时模板、已有项目与配方不覆盖新建草稿", async ({ page }) => {
  const draftId = "draft_" + "a".repeat(32);
  const projectId = recentProject.id;
  await page.route("**/recipes/draft/" + draftId, route => route.fulfill({ json: {
    projectId, draftId, revisionId: "rev_example", request: "配方中的木屋",
  } }));
  await page.goto("/");
  const editor = page.locator(".pf-brief textarea");
  await expect(editor).toBeEnabled();
  await page.evaluate(([key, value]) => sessionStorage.setItem(key, value), [legacyKey, prompt]);
  await page.reload();
  await expect(editor).toHaveValue(prompt);
  await options(page);
  await page.getByRole("checkbox", { name: "先确认方案" }).check();
  await page.getByRole("button", { name: "海岛生存", exact: true }).click();
  await expect(editor).toHaveValue(/热带浅水/);
  await page.goto("/?project=" + projectId);
  await page.getByRole("button", { name: "取消修改" }).waitFor();
  await editor.fill("旧项目的补充需求");
  await page.getByRole("button", { name: "取消修改" }).click();
  await expect(editor).toHaveValue(prompt);
  await page.goto("/?from=" + projectId + "&draft=" + draftId);
  await expect(editor).toHaveValue("配方中的木屋");
  await editor.fill("配方中的另一座木屋");
  await page.getByRole("button", { name: "取消草稿" }).click();
  await expect(editor).toHaveValue(prompt);
  await options(page);
  await expect(page.getByRole("checkbox", { name: "先确认方案" })).toBeChecked();
});

test("拒绝损坏的草稿，不能仅恢复文本并沿用默认自动生成", async ({ page }) => {
  const orders: string[] = [];
  page.on("request", request => { if (request.method() === "POST") orders.push(request.url()); });
  await page.addInitScript(key => {
    sessionStorage.setItem(key, JSON.stringify({
      prompt: "不应只恢复这段文字", planFirst: true, joint: "", regular: false,
      voxelChoice: { grid: 48, cellPx: 96 },
    }));
  }, draftKey);
  await page.goto("/");
  const editor = page.locator(".pf-brief textarea");
  await expect(editor).toBeEnabled();
  await expect(editor).toHaveValue("");
  await expect(page.locator(".pf-brief-submit")).toBeDisabled();
  await editor.press("Enter");
  await options(page);
  await expect(page.getByRole("checkbox", { name: "先确认方案" })).not.toBeChecked();
  expect(orders).toEqual([]);
});

test("标签页禁止草稿存储时仍能编辑并按已选规格生成", async ({ page }) => {
  await page.addInitScript(key => {
    const read = Storage.prototype.getItem;
    const write = Storage.prototype.setItem;
    Storage.prototype.getItem = function (name) {
      if (name === key) throw new DOMException("Unavailable", "SecurityError");
      return read.call(this, name);
    };
    Storage.prototype.setItem = function (name, value) {
      if (name === key) throw new DOMException("Unavailable", "QuotaExceededError");
      return write.call(this, name, value);
    };
  }, draftKey);
  await page.goto("/");
  await page.getByRole("radio", { name: "3D 体素" }).check();
  const editor = page.locator(".pf-brief textarea");
  await editor.fill(prompt);
  await options(page);
  await page.getByRole("checkbox", { name: "先确认方案" }).check();
  const sent = page.waitForRequest(launch);
  await editor.press("Enter");
  expect((await sent).postDataJSON()).toMatchObject({
    autoGenerate: false, planFirst: true,
    brief: { prompt, voxel: { grid: 32, cellPx: 64 } },
  });
});

import { expect, test } from "@playwright/test";
import { mockStudioApi } from "./studio-fixture";

const knight = "生成一名正面站立的重装骑士，银白色板甲，头盔顶部有红色羽毛，左手持圆形金色盾牌，右手持钢铁长剑，背后有深红色披风，双脚分开站稳。保持左右装备差异，完整三维结构，静态体素角色。";
const settings = "**/api/v1/settings";
const caps = "**/api/v1/generation/capabilities";
const launch = "**/api/v1/projects/launch";

test.beforeEach(async ({ page }) => {
  await mockStudioApi(page);
  await page.route(settings, route => route.fulfill({ json: { chat: { modelId: "fixture" } } }));
  await page.route(caps, route => route.fulfill({ json: { voxel: true } }));
});

test("骑士描述在提交前提示 3D，切换保留原文，只有确认才创建", async ({ page, isMobile }) => {
  const orders: unknown[] = [];
  await page.route(launch, route => {
    orders.push(route.request().postDataJSON());
    return route.fulfill({ status: 422, json: { code: "validation_failed", details: { reason: "voxel_delivery" } } });
  });
  await page.goto("/");
  const input = page.getByLabel("描述你的游戏素材需求");
  await expect(page.getByRole("radio", { name: "2D 像素" })).toBeChecked();
  await expect(page.getByLabel("像素引擎")).toBeHidden();
  await input.fill(knight);
  await expect(page.locator("#pf-mode-help")).toContainText("三维模型");
  const change = page.getByRole("button", { name: "切换到 3D" });
  await input.press("Enter");
  await expect(change).toBeFocused();
  if (isMobile) await change.tap();
  else await change.click();
  await expect(page.getByRole("radio", { name: "3D 体素" })).toBeChecked();
  await expect(input).toHaveValue(knight);
  await expect(input).toBeFocused();
  await expect(page.getByLabel("体素网格")).toBeHidden();
  await page.getByRole("button", { name: "试改样例" }).click();
  const sample = page.getByRole("dialog", { name: "试改样例" });
  await expect(sample.getByRole("button", { name: "3D 体素" })).toHaveAttribute("aria-pressed", "true");
  await expect(sample.getByRole("group", { name: "体素预览" })).toHaveAttribute("data-mode", "atlas");
  await sample.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(input).toHaveValue(knight);
  expect(orders).toEqual([]);
  await page.getByRole("button", { name: /创建项目/ }).click();
  await expect(page.locator(".pf-brief-status")).toContainText("静态素材");
  expect(orders).toEqual([expect.objectContaining({ brief: {
    prompt: knight, locale: "zh-CN", productionMode: "agent", voxel: { grid: 32, cellPx: 64 },
  } })]);
});

test("二维体素风、真实清单和未分类错误的反馈不同", async ({ page }) => {
  const input = page.getByLabel("描述你的游戏素材需求");
  const reasons = [undefined, { expected: 3, listed: 2 }, { reason: "voxel_opt_in" }];
  await page.route(launch, route => route.fulfill({ status: 422, json: { code: "validation_failed", details: reasons.shift() } }));
  await page.goto("/");
  await expect(page.getByRole("radio", { name: "2D 像素" })).toBeChecked();
  await input.fill("一张 2D 体素风精灵图");
  await input.press("Enter");
  const error = page.locator(".pf-brief-status");
  await expect(error).toContainText("主体");
  await expect(error).not.toContainText("清单");
  await input.fill("三件道具");
  await input.press("Enter");
  await expect(error).toContainText("要求 3 项，识别到 2 项");
  await input.fill("重装骑士");
  await input.press("Enter");
  await expect(page.getByRole("button", { name: "切换到 3D" })).toBeVisible();
  await expect(input).toHaveValue("重装骑士");
  await expect(error).toHaveCount(0);
});

test("3D 不可用不提交错误类型，未配模型时可直接试改并保存描述", async ({ page }) => {
  const submitted: string[] = [];
  await page.route(caps, route => route.fulfill({ json: { voxel: false } }));
  await page.route(settings, route => route.fulfill({ json: { agent: { mode: "builtin" }, chat: null, image: null } }));
  page.on("request", r => { if (r.method() === "POST" && r.url().includes("/api/")) submitted.push(r.url()); });
  await page.goto("/");
  const input = page.getByLabel("描述你的游戏素材需求");
  await input.fill(knight);
  await expect(page.locator("#pf-mode-help")).toContainText("无法制作三维模型");
  await input.press("Enter");
  await page.getByRole("button", { name: "修改描述" }).click();
  await expect(input).toHaveValue(knight);
  await input.fill("蓝色宝石");
  await expect(page.getByRole("button", { name: "试改样例" })).toBeInViewport();
  await page.getByRole("button", { name: "配置模型", exact: true }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await page.goto("/");
  await expect(input).toHaveValue("蓝色宝石");
  expect(submitted).toEqual([]);
});

test("3D 不会误交动画，明确同时要求模型和动画时只提示修改描述", async ({ page }) => {
  const orders: string[] = [];
  page.on("request", r => { if (r.method() === "POST" && r.url().includes("/api/")) orders.push(r.url()); });
  await page.goto("/");
  await page.getByRole("radio", { name: "3D 体素" }).check();
  const input = page.getByLabel("描述你的游戏素材需求");
  await input.fill("制作重装骑士的体素模型和待机动画");
  await expect(page.locator("#pf-mode-help")).toContainText("3D 暂不支持动画");
  await page.getByRole("button", { name: "修改描述" }).click();
  await expect(input).toBeFocused();
  await input.fill("重装骑士的待机动画");
  await page.getByRole("button", { name: "切换到 2D" }).click();
  await expect(page.getByRole("radio", { name: "2D 像素" })).toBeChecked();
  await expect(input).toHaveValue("重装骑士的待机动画");
  await expect(page.getByRole("button", { name: /创建项目/ })).toBeEnabled();
  expect(orders).toEqual([]);
});

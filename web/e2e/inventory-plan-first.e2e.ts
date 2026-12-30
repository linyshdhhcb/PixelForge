import { expect, test } from "@playwright/test";
import { createdProjectId, mockStudioApi, recentProject } from "./studio-fixture";

const launch = "**/api/v1/projects/launch";
const list = "铜钥匙｜青铜色\n背包｜红色";
const numbered = "生成 2 个道具\n1. 铜钥匙：青铜色\n2. 背包：红色";
const inventory = { project: { ...recentProject, id: createdProjectId }, autoProduction: true };

test.beforeEach(async ({ page }) => {
  await mockStudioApi(page);
  await page.route("**/api/v1/settings", route => route.fulfill({
    json: { chat: { modelId: "fixture" }, image: { modelId: "fixture-image" } },
  }));
  await page.goto("/");
  await page.getByRole("button", { name: "生成设置" }).click();
  await page.getByRole("checkbox", { name: "先确认方案" }).check();
});

test("简单清单提交前提示模式冲突，切换保留原文和生成方式，须再次提交", async ({ page, isMobile }, info) => {
  const orders: unknown[] = [];
  await page.route(launch, route => {
    orders.push(route.request().postDataJSON());
    return route.fulfill({ status: 201, json: inventory });
  });
  const input = page.getByLabel("描述你的游戏素材需求");
  const mode = page.getByRole("combobox", { name: "生成方式" });
  await mode.selectOption("image");
  await input.fill(list);
  const change = page.getByRole("button", { name: "切换到自动生成" });
  await expect(change).toHaveAccessibleDescription(/素材清单不支持「先确认方案」/);
  await input.press("Enter");
  await expect(change).toBeFocused();
  await expect(page.locator("#pf-mode-help")).toContainText("切换本身不会启动任务");
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath("inventory-plan-first.png"), scale: "css" });
  if (isMobile) await change.tap();
  else await change.press("Enter");
  await expect(page.getByRole("checkbox", { name: "先确认方案" })).not.toBeChecked();
  await expect(page.locator("#pf-launch-summary")).toContainText("直接生成");
  await expect(input).toHaveValue(list);
  await expect(mode).toHaveValue("image");
  expect(orders).toEqual([]);
  await input.press("Enter");
  await expect(page).toHaveURL(/scope\?view=inventory/);
  expect(orders).toEqual([expect.objectContaining({
    autoGenerate: true, brief: { prompt: list, locale: "zh-CN", productionMode: "image" },
  })]);
  expect(orders[0]).not.toHaveProperty("planFirst");
});

test("编号清单按服务端拒绝原因纠正，仅用户重提才发送自动处理请求", async ({ page }) => {
  const orders: unknown[] = [];
  await page.route(launch, route => {
    const payload = route.request().postDataJSON();
    orders.push(payload);
    if (payload.planFirst) return route.fulfill({
      status: 400, json: { code: "validation_failed", details: { reason: "inventory_plan_first" } },
    });
    return route.fulfill({ status: 201, json: inventory });
  });
  const input = page.getByLabel("描述你的游戏素材需求");
  await input.fill(numbered);
  await input.press("Enter");
  await expect(page.locator("#pf-mode-help")).toContainText("素材清单不支持");
  await expect(page.getByText(/请先写明要画的主体/)).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: "先确认方案" })).toBeChecked();
  await page.locator(".pf-language-select").selectOption("en");
  const change = page.getByRole("button", { name: "Switch to automatic" });
  await expect(change).toHaveAccessibleDescription(/Switching alone starts no jobs/);
  await change.click();
  await expect(page.locator(".pf-brief textarea")).toHaveValue(numbered);
  await expect(page.locator("#pf-launch-summary")).toContainText("Generate");
  expect(orders).toEqual([expect.objectContaining({ planFirst: true, autoGenerate: false })]);
  await page.locator(".pf-brief-submit").click();
  await expect(page).toHaveURL(/scope\?view=inventory/);
  expect(orders).toHaveLength(2);
  expect(orders[1]).toMatchObject({ autoGenerate: true, brief: { prompt: numbered } });
  expect(orders[1]).not.toHaveProperty("planFirst");
});

test("清单项数不符仍按真实计数提示，单行描述可继续先确认", async ({ page }) => {
  const orders: unknown[] = [];
  await page.route(launch, route => {
    orders.push(route.request().postDataJSON());
    return route.fulfill({ status: 422, json: {
      code: "coverage_incomplete", details: { expected: 3, listed: 2 },
    } });
  });
  const input = page.getByLabel("描述你的游戏素材需求");
  await input.fill("生成 3 个道具\n" + list);
  await input.press("Enter");
  await expect(page.locator(".pf-brief-status[role=alert]")).toContainText("要求 3 项，识别到 2 项");
  await input.fill("铜钥匙｜青铜色");
  await expect(page.locator("#pf-launch-summary")).toContainText("先看方案");
  await expect(page.getByRole("button", { name: "切换到自动生成" })).toHaveCount(0);
  expect(orders).toHaveLength(1);
});

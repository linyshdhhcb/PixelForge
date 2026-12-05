import { expect, test, type Page } from "@playwright/test";
import { brief, createdProjectId, expectedSubmission, mockStudioApi, recentProject, variants } from "./studio-fixture";

async function expectNoHorizontalOverflow(page: Page) {
  await expect.poll(() => page.evaluate(() =>
    document.documentElement.scrollWidth - window.innerWidth,
  )).toBeLessThanOrEqual(1);
}

test.beforeEach(async ({ page }) => {
  await mockStudioApi(page);
  await page.goto("/");
  await expect(page.getByRole("link", { name: new RegExp(recentProject.name) })).toBeVisible();
});

test("工作区导航、项目检索和语言切换", async ({ page, isMobile }) => {
  const prompt = page.getByRole("textbox", { name: "描述你的游戏素材需求" });
  const search = page.getByRole("searchbox", { name: "搜索项目或模板…" });
  const menu = page.getByRole("button", { name: "菜单" });
  const navigation = page.getByRole("navigation", { name: "本地工作区" });
  await expect(prompt).toHaveValue("");
  await expect(page.getByRole("button", { name: "创建项目" })).toBeDisabled();
  await expectNoHorizontalOverflow(page);

  await page.getByRole("button", { name: "English" }).click();
  await expect(page.getByRole("textbox", { name: "Describe your game assets" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Describe your game assets" })).toBeVisible();
  await page.getByRole("button", { name: "中文" }).click();
  await expect(prompt).toBeVisible();

  if (isMobile) {
    await expect(navigation).toBeHidden();
    await menu.tap();
    await expect(menu).toHaveAttribute("aria-expanded", "true");
  } else {
    await expect(menu).toBeHidden();
    await page.keyboard.press("Control+k");
    await expect(search).toBeFocused();
  }
  await navigation.getByRole("link", { name: "资产工厂" }).click();
  await expect(page).toHaveURL(/\/studio#plan$/);
  await expect(page.getByRole("heading", { name: "选择项目" })).toBeVisible();
  await expect(prompt).toHaveCount(0);
  if (isMobile) await expect(menu).toHaveAttribute("aria-expanded", "false");
  await expectNoHorizontalOverflow(page);

  await search.fill(recentProject.name);
  await search.press("Enter");
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("link", { name: new RegExp(recentProject.name) })).toBeVisible();
  await expect(page.getByRole("link", { name: /海岛航线/ })).toHaveCount(0);
  await page.getByRole("link", { name: new RegExp(recentProject.name) }).click();
  await expect(page).toHaveURL(new RegExp(`/studio\\?project=${recentProject.id}$`));
  await expect(page.getByRole("heading", { name: "确认资产计划" })).toBeVisible();
});

test("页面滚动时显示滑块，停止滚动后隐藏", async ({ page }, testInfo) => {
  const scrollbar = page.locator(".os-scrollbar-vertical");
  await expect(scrollbar).toHaveCSS("opacity", "0");
  await testInfo.attach("首页", { body: await page.screenshot(), contentType: "image/png" });
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  const paintedOpacity = async () => {
    // Headless WebKit may defer scroll events and transitions until it paints.
    await page.screenshot();
    return scrollbar.evaluate(element => Number(getComputedStyle(element).opacity));
  };
  await expect.poll(paintedOpacity).toBeGreaterThan(0.5);
  await testInfo.attach("滚动后", { body: await page.screenshot(), contentType: "image/png" });
  await expect.poll(paintedOpacity).toBe(0);
});

test("需求、变体选择、生成质检、预览和下载", async ({ page }) => {
  await page.getByRole("textbox", { name: "描述你的游戏素材需求" }).fill(brief);
  const planRequest = page.waitForRequest(request => request.url().endsWith("/generation/asset-plans") && request.method() === "POST");
  await page.getByRole("button", { name: "创建项目" }).click();
  expect((await planRequest).postDataJSON()).toMatchObject({ prompt: brief, locale: "zh-CN" });
  await expect(page).toHaveURL(new RegExp(`/studio\\?project=${createdProjectId}#plan$`));
  await expect(page.getByRole("heading", { name: "确认资产计划" })).toBeVisible();

  const required = page.getByRole("checkbox", { name: new RegExp(variants[0].label) });
  const optional = page.getByRole("checkbox", { name: new RegExp(variants[1].label) });
  const generate = page.getByRole("button", { name: "生成所选变体" });
  await expect(required).toBeChecked();
  await expect(optional).not.toBeChecked();
  await required.uncheck();
  await expect(generate).toBeDisabled();
  await required.check();
  await optional.check();

  const runRequest = page.waitForRequest(request => request.url().endsWith("/generation/asset-runs") && request.method() === "POST");
  await generate.click();
  expect((await runRequest).postDataJSON()).toEqual(expectedSubmission);
  await expect(page).toHaveURL(/#run-history$/);
  await expect(page.locator("#quality").getByText("质检通过", { exact: true })).toBeVisible();
  await expect(page.locator("#quality").locator("[data-state='passed']")).toHaveText("2");
  await page.getByRole("link", { name: "查看产物" }).click();
  await expect(page).toHaveURL(/#results$/);
  await page.getByRole("combobox", { name: "选择素材" }).selectOption("file_open");
  const image = page.getByRole("img", { name: "铜边宝箱 · 打开状态" });
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate(el => (el as HTMLImageElement).naturalWidth)).toBe(16);
  await expectNoHorizontalOverflow(page);

  const format = page.getByRole("combobox", { name: "图片格式" });
  await format.selectOption("jpeg");
  await expect(page.getByLabel("JPEG 背景")).toBeVisible();
  await format.selectOption("svg");
  await expect(page.getByLabel("JPEG 背景")).toHaveCount(0);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "下载图片" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("pixelforge-chest-open.svg");
  expect(await file.failure()).toBeNull();
});

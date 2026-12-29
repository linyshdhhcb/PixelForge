import { expect, test, type Locator } from "@playwright/test";
import { brief, createdProjectId, mockStudioApi, recentProject } from "./studio-fixture";

// Only sample solid surfaces. Illustrated headers and preview art are checked in screenshots.
async function readable(element: Locator) {
  await expect(element).toBeVisible();
  const { ratio, foreground, background } = await element.evaluate(node => {
    function luminance(color: string) {
      const rgb = color.match(/^rgb\((\d+), (\d+), (\d+)\)$/);
      if (!rgb) throw new Error("Expected an opaque sRGB surface, got " + color);
      const [r, g, b] = rgb.slice(1).map(channel => {
        const value = Number(channel) / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return r * 0.2126 + g * 0.7152 + b * 0.0722;
    }
    const foreground = getComputedStyle(node).color;
    for (let parent: Element | null = node; parent; parent = parent.parentElement) {
      const { backgroundColor: background, backgroundImage } = getComputedStyle(parent);
      if (backgroundImage.includes("gradient(")) throw new Error("Gradient background requires visual verification");
      if (background === "rgba(0, 0, 0, 0)") continue;
      const a = luminance(foreground), b = luminance(background);
      return { ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), foreground, background };
    }
    throw new Error("No opaque background");
  });
  expect(ratio, `${element} · ${foreground} / ${background}`).toBeGreaterThanOrEqual(4.5);
}

test.beforeEach(async ({ page }) => {
  await mockStudioApi(page);
  await page.route("**/api/v1/settings", route => route.fulfill({
    json: { revision: null, chat: { modelId: "fixture" }, image: null, agent: { mode: "builtin" } },
  }));
  await page.goto("/");
  await expect(page.getByRole("link", { name: new RegExp(recentProject.name) })).toBeVisible();
  await page.getByRole("button", { name: "切换到浅色" }).click();
  await expect(page.locator(".pf-shell")).toHaveAttribute("data-theme", "light");
});

test("浅色项目卡片、规划变体和验收搜索保持可读", async ({ page }, info) => {
  const card = page.getByRole("link", { name: new RegExp(recentProject.name) });
  await readable(card.locator("time"));
  await readable(card.locator(".pf-card-action"));
  await page.getByRole("textbox", { name: "描述你的游戏素材需求" }).fill(brief);
  await page.locator(".pf-brief-submit").click();
  const project = "/studio/projects/" + createdProjectId;
  await expect(page).toHaveURL(new RegExp(project + "/scope$"));
  const choices = page.locator(".cr-choices li");
  await expect(choices).toHaveCount(2);
  await readable(page.locator(".cr-spec h1"));
  await readable(page.locator("#plan-choices"));
  for (const row of [choices.first(), choices.last()]) {
    await readable(row.locator("button span"));
    await readable(row.locator("button small"));
  }
  await choices.last().getByRole("checkbox").check();
  await page.getByRole("button", { name: "预检范围" }).click();
  await readable(page.locator(".cr-budget strong"));
  await page.screenshot({ path: info.outputPath("scope-light.png"), scale: "css", fullPage: true });
  await page.goto(project + "/scope?details=1");
  await readable(page.locator(".pw-release-panel > summary"));
  await page.goto(project + "/review");
  await readable(page.locator(".pw-review-search input"));
  await readable(page.locator(".pw-preview-label"));
  await page.goto("/studio");
  await readable(page.locator(".pf-projects-banner .outline"));
  await readable(card.locator(".pf-card-action"));
  await page.screenshot({ path: info.outputPath("projects-light.png"), scale: "css" });
});

test("生产完成后浅色进度、预览缩放与交付格式保持可读", async ({ page }) => {
  const project = "/studio/projects/" + createdProjectId;
  await page.locator('.pf-brief textarea').fill(brief);
  await page.locator(".pf-brief-submit").click();
  await page.getByRole("button", { name: "预检范围" }).click();
  await page.getByRole("button", { name: "确认范围并生成" }).click();
  await expect(page).toHaveURL(/\/production\?/);
  await page.goto(project + "/production");
  await expect(page.locator(".pw-page-heading .pw-state")).toHaveText("已完成");
  await readable(page.locator(".pw-page-heading .pw-state"));
  await readable(page.locator('.pw-stages [data-state="complete"]').first());
  await page.goto(project + "/review");
  await readable(page.locator(".pf-detail-zoom select"));
  await page.goto(project + "/delivery");
  const formats = page.locator(".pf-detail-format-options");
  await readable(formats.locator("input:checked + span"));
  await readable(formats.locator("input:not(:checked) + span").first());
});

test("浅色资产库的状态、筛选和视图切换可辨认", async ({ page }) => {
  const assets = ["approved", "candidate", "rejected"].map(status => ({
    id: "ast_" + status, status, projectId: recentProject.id, projectName: recentProject.name,
    name: "铜宝箱 " + status, family: "item", kind: "misc", form: "still", motion: "static",
    createdAt: "2026-12-05T09:30:00.000Z",
  }));
  await page.route("**/api/v1/assets/search*", route => route.fulfill({ json: { assets, page: 1, limit: 20, total: assets.length } }));
  await page.goto("/library");
  for (const { status } of assets) await readable(page.locator('.pf-library-card-meta [data-state="' + status + '"]'));
  await readable(page.locator(".pf-library-filters input[name=q]"));
  await readable(page.locator('.pf-library-view [aria-current="true"]'));
  await expect(page.locator('.pf-library-header')).toHaveCSS("background-image", /asset-library-banner/);
  await page.locator(".pf-library-view a").last().click();
  await expect(page.locator(".pf-library-grid")).toHaveAttribute("data-view", "list");
  await readable(page.locator('.pf-library-view [aria-current="true"]'));
});

test("浅色配置中的已选状态、错误提示和预览可读", async ({ page }, info) => {
  await page.route("**/api/v1/settings", route => route.fulfill({
    json: { revision: null, chat: null, image: null, agent: { mode: "builtin" } },
  }));
  await page.goto("/settings");
  await readable(page.locator('.pf-config-state[data-active="true"]'));
  await readable(page.locator(".pf-config-modes label:has(input:checked)"));
  await readable(page.locator(".pf-config-actions .pf-config-cta:enabled"));
  await page.goto("/integrations");
  const path = page.locator('[name="repository-path"]');
  await page.getByRole("combobox", { name: "授权项目" }).selectOption(recentProject.id);
  await path.fill("relative");
  await expect(path).toHaveAttribute("aria-invalid", "true");
  await readable(path);
  await readable(page.locator(".pf-mcp-error"));
  await readable(page.locator(".pf-mcp-empty"));
  await expect(page.getByRole("button", { name: "复制配置" })).toBeDisabled();
  await path.fill("C:/Dev/PixelForge");
  await page.getByRole("button", { name: /Claude Code/ }).click();
  await readable(page.locator('.pf-mcp-client-pick [aria-pressed="true"] small'));
  await readable(page.locator(".pf-mcp-code pre code"));
  await expect(page.getByRole("button", { name: "复制配置" })).toBeEnabled();
  await page.screenshot({ path: info.outputPath("integrations-light.png"), scale: "css", fullPage: true });
});

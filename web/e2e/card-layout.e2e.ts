import { expect, test, type Locator } from "@playwright/test";
import { mockStudioApi, recentProject } from "./studio-fixture";

const longName = "为森林冒险游戏绘制一件道具「月光提灯」，32×32 像素，透明背景，单帧静态，黄铜提手，蓝色发光水晶，轮廓清晰";
const names = ["星霜药瓶", longName, "BlueCrystal".repeat(12), "铁锤", "矿石", "盾牌", "宝箱", "小屋", "银剑"];
const projects = names.map((name, i) => ({
  ...recentProject, id: "prj_gallery" + i, name, assetCount: i, activeJobs: i === 2 ? 3 : 0,
}));

async function expectAligned(cards: Locator, rows: string[]) {
  const positions = await cards.evaluateAll(async (elements, selectors) => {
    await document.fonts.ready;
    return elements.map(el => {
      const card = el.getBoundingClientRect();
      const title = el.querySelector("strong")!;
      const line = parseFloat(getComputedStyle(title).lineHeight);
      return {
        height: card.height, lines: title.getBoundingClientRect().height / line,
        offsets: selectors.map(selector => el.querySelector(selector)!.getBoundingClientRect().top - card.top),
      };
    });
  }, rows);
  expect(positions.length).toBeGreaterThan(1);
  for (const card of positions) {
    expect(card.lines).toBeLessThanOrEqual(2.01);
    expect(Math.abs(card.height - positions[0]!.height)).toBeLessThanOrEqual(1);
    card.offsets.forEach((y, i) => expect(Math.abs(y - positions[0]!.offsets[i]!)).toBeLessThanOrEqual(1));
  }
}

test("长短项目名混排时，首页和全部项目的封面、信息与操作对齐", async ({ page, isMobile }) => {
  await mockStudioApi(page);
  await page.route("**/api/v1/projects", route => route.fulfill({ json: { projects } }));
  for (const path of ["/", "/studio"]) {
    await page.goto(path);
    const cards = page.locator(".pf-project-tile");
    await expect(cards).toHaveCount(path === "/" ? 4 : projects.length);
    await expect(cards.nth(1).locator("strong")).toHaveAttribute("title", longName);
    const rows = [".pf-card-art", "strong", ".pf-meta", "time", ".pf-card-action"];
    await expectAligned(cards, rows);
    if (path === "/studio") {
      await page.setViewportSize({ width: isMobile ? 320 : 560, height: 844 });
      await page.locator(".pf-language-select").selectOption("en");
      await expectAligned(cards, [...rows, ".pf-project-tools"]);
    }
  }
});

test("资产卡片长名称和所属项目不挤动日期与状态", async ({ page }) => {
  await mockStudioApi(page);
  const assets = projects.map((project, i) => ({
    id: "ast_card" + i, projectId: project.id, projectName: project.name, name: names[names.length - 1 - i],
    family: i % 2 ? "character" : "item", form: i % 2 ? "clip" : "still", kind: "misc",
    status: i % 2 ? "candidate" : "approved", createdAt: project.lastActivityAt,
  }));
  await page.route("**/api/v1/assets/search*", route => route.fulfill({ json: { assets, page: 1, limit: 20, total: assets.length } }));
  for (const path of ["/library", "/library?view=list"]) {
    await page.goto(path);
    const cards = page.locator(".pf-library-grid a");
    await expect(cards).toHaveCount(assets.length);
    await expect(cards.locator("strong").filter({ hasText: longName })).toHaveAttribute("title", longName);
    for (const language of ["中文", "English"]) {
      await page.locator(".pf-language-select").selectOption(language === "中文" ? "zh-CN" : "en");
      await expectAligned(cards, [".pf-library-art", "strong", "time", "[data-state]"]);
    }
  }
});

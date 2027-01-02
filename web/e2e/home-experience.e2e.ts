import { expect, test } from "@playwright/test";
import { mockStudioApi, recentProject } from "./studio-fixture";

test.beforeEach(async ({ page }) => {
  await mockStudioApi(page);
  await page.route("**/api/v1/generation/capabilities", route => route.fulfill({ json: { voxel: true } }));
  await page.route("**/api/v1/settings", route => route.fulfill({ json: {
    agent: { mode: "builtin" }, chat: null, characterReviewAvailable: false,
  } }));
});

test("延迟返回的体素能力不移动输入框和主按钮", async ({ page }) => {
  const ready = Promise.withResolvers<void>();
  await page.route("**/api/v1/generation/capabilities", async route => {
    await ready.promise;
    await route.fulfill({ json: { voxel: true } });
  });
  await page.goto("/");
  const input = page.locator(".pf-brief textarea");
  const submit = page.locator(".pf-brief-submit");
  await expect(input).toBeEnabled();
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator(".pf-brief-hint")).toHaveCSS("visibility", "hidden");
  await expect(page.locator(".pf-brief-keys")).toHaveCSS("opacity", "0");
  const before = await Promise.all([input.boundingBox(), submit.boundingBox()]);
  ready.resolve();
  await expect(page.getByRole("radio", { name: "3D 体素" })).toBeVisible();
  for (const [index, element] of [input, submit].entries()) {
    expect(Math.abs((await element.boundingBox())!.y - before[index]!.y)).toBeLessThanOrEqual(1);
  }
});

test("刷新时首屏保持已选主题、侧栏宽度和横幅位置", async ({page}, info) => {
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.setItem("pf:canvas-theme", "light");
    localStorage.setItem("pixelforge.sidebar", "collapsed");
    sessionStorage.removeItem("pixelforge:home-hero-intro");
  });
  const scripts = Promise.withResolvers<void>();
  await page.route("**/_next/static/chunks/**", async route => {
    if (route.request().resourceType() === "script") await scripts.promise;
    await route.continue();
  });
  const banner = page.locator(".pf-hero");
  const geometry = () => banner.evaluate(node => {
    const {x, width} = node.getBoundingClientRect();
    return [Math.round(x), Math.round(width)];
  });
  let before: number[];
  try {
    await page.reload({waitUntil:"commit"});
    await expect(banner).toBeVisible();
    await expect(page.locator(".pf-shell")).toHaveCSS("background-color","rgb(238, 243, 247)");
    before=await geometry();
  } finally { scripts.resolve(); }
  await expect(page.locator(".pf-shell")).toHaveAttribute("data-theme","light");
  await expect(page.locator(".pf-shell")).toHaveAttribute("data-sidebar-collapsed","true");
  await expect(page.locator(".os-scrollbar-vertical")).toBeAttached();
  await expect(page.getByRole("radio",{name:"2D 像素"})).toBeChecked();
  expect(await geometry()).toEqual(before);
  await expect(page.locator(".pf-hero-art img")).toHaveCSS("transform","none");
  await page.screenshot({path:info.outputPath("reload-stable.png"),scale:"css"});
});

test("空工作区能看见模板，选择、切换和撤回不发送生成任务", async ({ page, isMobile }, info) => {
  const writes: string[] = [];
  page.on("request", request => {
    if (request.method() !== "GET" && request.url().includes("/api/")) writes.push(request.method());
  });
  await page.route("**/api/v1/projects", route => route.fulfill({ json: { projects: [] } }));
  await page.goto("/");
  const input = page.getByLabel("描述你的游戏素材需求");
  await expect(page.getByText("创建项目后，可以在这里继续创作。")).toBeVisible();
  await page.locator(".pf-hero-art img").evaluate((img: HTMLImageElement) => img.decode());
  const farm = page.getByRole("button", { name: "农场经营 RPG", exact: true });
  await expect(farm).toBeInViewport();
  await expect(input).toHaveValue("");
  await page.screenshot({ path: info.outputPath("home-first.png"), scale: "css" });
  if (isMobile) await farm.tap();
  else await farm.press("Enter");
  await expect(farm).toHaveAttribute("aria-pressed", "true");
  await expect(input).toBeFocused();
  await expect(input).toBeInViewport({ ratio: 1 });
  const template = await input.inputValue();
  expect(template).toContain("农场地图");
  await page.reload();
  await expect(input).toHaveValue(template);
  await input.fill("方形绿宝石");
  await page.getByRole("button", { name: "海岛生存", exact: true }).click();
  await expect(input).toHaveValue(/热带浅水/);
  await page.getByRole("radio", { name: "3D 体素" }).check();
  await expect(input).toHaveValue("方形绿宝石");
  await expect(farm).toHaveCount(0);
  await expect(page.locator(".pf-brief-submit")).toContainText("配置模型");
  expect(writes).toEqual([]);
});

test("创作区加载本地中文字体，输入时保留焦点和操作位置", async ({ page, isMobile }) => {
  await page.goto("/");
  const editor = page.getByLabel("描述你的游戏素材需求");
  const count = page.locator(".pf-brief-hint > span:last-child");
  await expect(page.getByRole("radio", { name: "2D 像素" })).toBeChecked();
  await expect(count).toBeHidden();
  await expect(editor).toHaveCSS("font-family", /Noto Sans SC UI/);
  // WebKit returns only the first face when load() receives a fallback list.
  // Inspect the fonts loaded by the page itself without requesting extra ones.
  const faces = await page.evaluate(async () => {
    await document.fonts.ready;
    return Array.from(document.fonts).filter(face => face.status === "loaded").map(face => face.family);
  });
  expect(faces.some(family => family.includes("Noto Sans SC UI"))).toBe(true);
  await expect(editor).toHaveCSS("font-size", isMobile ? "16px" : "17px");
  const submit = page.locator(".pf-brief-submit");
  const original = (await submit.boundingBox())!;
  await editor.fill("星光提灯");
  await expect(count).toHaveText("4 字");
  await expect(editor).toBeFocused();
  await expect(submit).toBeEnabled();
  expect(Math.abs((await submit.boundingBox())!.y - original.y)).toBeLessThanOrEqual(1);
  if (!isMobile) await expect(page.locator(".pf-brief-keys")).toHaveCSS("opacity", "1");
  await editor.fill("");
  await expect(count).toBeHidden();
  await expect(submit).toBeDisabled();
});

test("创作指南归还焦点，项目读取失败可独立重试，搜索无结果可以清除", async ({ page }) => {
  let offline = true;
  await page.route("**/api/v1/projects", route => offline
    ? route.fulfill({ status: 503, json: { code: "unavailable" } }) : route.fallback());
  await page.goto("/");
  const retry = page.getByRole("button", { name: "重试", exact: true });
  await expect(retry).toBeVisible();
  const input = page.getByLabel("描述你的游戏素材需求");
  await input.fill("铜箱");
  const trigger = page.getByRole("button", { name: "创作指南" });
  await trigger.press("Enter");
  await expect(page.getByRole("dialog")).toContainText("规划也可能收费");
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  offline = false;
  await retry.click();
  const project = page.getByRole("link", { name: new RegExp(recentProject.name) });
  await expect(project).toBeVisible();
  await expect(input).toHaveValue("铜箱");
  const search = page.getByRole("searchbox");
  await search.fill("不存在的项目");
  await search.press("Enter");
  await expect(page.locator("#projects")).toBeFocused();
  await expect(project).toHaveCount(0);
  await page.getByRole("button", { name: "清除搜索" }).click();
  await expect(project).toBeVisible();
  await expect(search).toHaveValue("");
});

test("英文和浅色在不同视口下保持提交入口和项目位置可见", async ({ page, isMobile }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "切换到浅色" }).click();
  await page.locator(".pf-language-select").selectOption("en");
  const submit = page.locator(".pf-brief-submit");
  await expect(submit).toHaveText("Create project");
  for (const width of isMobile ? [320, 390] : [1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: isMobile ? 844 : 900 });
    await expect(submit).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    expect(await page.locator(".pf-quick-actions button:visible").evaluateAll(nodes =>
      nodes.every(el => el.scrollWidth <= el.clientWidth + 1))).toBe(true);
  }
  await page.getByRole("link", { name: new RegExp(recentProject.name) }).click();
  const name = page.getByRole("navigation", { name: "Breadcrumb" }).getByText(recentProject.name);
  await expect(name).toBeVisible();
  expect((await name.boundingBox())!.width).toBeGreaterThan(45);
});

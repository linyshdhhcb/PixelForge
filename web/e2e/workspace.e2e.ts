import { expect, test, type Page } from "@playwright/test";
import { brief, createdProjectId, expectedSubmission, fixtureSummary, mockStudioApi, plan, recentProject, variants } from "./studio-fixture";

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

test("首页编辑器支持回车提交、换行和输入法选字", async ({ page, isMobile }, info) => {
  const editor = page.getByRole("textbox", { name: "描述你的游戏素材需求" });
  const submit = page.getByRole("button", { name: "创建项目" });
  const tooltip = page.getByTitle("创建项目", { exact: true });
  const launches: string[] = [];
  const releaseLaunch = Promise.withResolvers<void>();
  await page.route("**/api/v1/projects/launch", async route => {
    launches.push(route.request().postDataJSON().brief.prompt);
    await releaseLaunch.promise;
    return route.fallback();
  });

  await expect(tooltip.getByRole("button", { name: "创建项目" })).toBeDisabled();
  await expect(submit).toHaveText("创建项目");
  await expect(editor).toHaveAttribute("enterkeyhint", "send");
  await editor.press("Enter");
  await expect(editor).toHaveValue("");

  const line = "画一扇苔藓石门";
  await editor.fill(line);
  await editor.press("End");
  await editor.press("Shift+Enter");
  await expect(editor).toHaveValue(line + "\n");
  await editor.press("End");
  await page.keyboard.insertText("透明背景");
  const prompt = line + "\n透明背景";
  await expect(editor).toHaveValue(prompt);

  const compositionKeys = await editor.evaluate(element => {
    const enter = { key: "Enter", bubbles: true, cancelable: true };
    const composing = new KeyboardEvent("keydown", { ...enter, isComposing: true });
    const compositionEnd = new KeyboardEvent("keydown", enter);
    Object.defineProperty(compositionEnd, "keyCode", { value: 229 });
    return [element.dispatchEvent(composing), element.dispatchEvent(compositionEnd)];
  });
  expect(compositionKeys).toEqual([true, true]);
  expect(launches).toEqual([]);
  await expect(submit).toBeEnabled();
  const [formBox, editorBox, submitBox] = await Promise.all([
    page.locator(".pf-brief").boundingBox(), editor.boundingBox(), submit.boundingBox(),
  ]);
  expect(editorBox!.x - formBox!.x).toBeLessThanOrEqual(16);
  expect(editorBox!.width).toBeGreaterThanOrEqual(formBox!.width - 32);
  expect(submitBox!.width).toBeGreaterThanOrEqual(90);
  expect(submitBox!.height).toBeGreaterThanOrEqual(44);
  await expectNoHorizontalOverflow(page);
  if (!isMobile) await submit.hover();
  const screenshot = info.outputPath("home-prompt.png");
  await page.screenshot({ path: screenshot });
  await info.attach("首页提示词编辑器", { path: screenshot, contentType: "image/png" });

  try {
    await editor.press("Enter");
    await expect(submit).toBeDisabled();
    await expect(submit.locator("use")).toHaveAttribute("href", "/icons/home-ui.svg#loader");
    await expect(page.getByRole("status").filter({ hasText: "正在提交…" })).toHaveCount(1);
  } finally {
    releaseLaunch.resolve();
  }
  await expect(page).toHaveURL(new RegExp(`/studio/projects/${createdProjectId}/scope$`));
  expect(launches).toEqual([prompt]);
  await page.goto("/");
  await expect(editor).toHaveValue("");
});

test("新建草稿可撤回模板、刷新恢复，缺项清单显示实际数目", async ({ page }) => {
  const editor = page.getByRole("textbox", { name: "描述你的游戏素材需求" });
  const draft = "生成 3 个技能\n1. 赤曜熔环\n2. 霜雷";
  await editor.fill(draft);
  await page.getByRole("button", { name: "海岛生存", exact: true }).click();
  await expect(editor).not.toHaveValue(draft);
  await page.getByRole("button", { name: "恢复原输入" }).click();
  await expect(editor).toHaveValue(draft);
  await page.reload();
  await expect(editor).toHaveValue(draft);
  await page.route("**/api/v1/projects/launch", route => route.fulfill({
    status: 422, json: { code: "coverage_incomplete", details: { expected: 3, listed: 2 } },
  }));
  await page.getByRole("button", { name: "创建项目" }).click();
  await expect(page.locator(".pf-brief-status[data-error]")).toContainText("要求 3 项，识别到 2 项");
  await expect(editor).toHaveValue(draft);
  await editor.fill(draft + "\n3. 琉璃镜");
  await expect(page.locator(".pf-brief-status[data-error]")).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
});

test("首页动效适配鼠标、触控和减少动态效果", async ({ page, isMobile }, info) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => {
    document.addEventListener("animationstart", event => document.documentElement.classList.add("seen-" + event.animationName));
  });
  await page.evaluate(() => sessionStorage.clear());
  await page.goto("about:blank");
  await page.goto("/");

  const root = page.locator("html");
  const engine = page.getByRole("combobox", { name: "像素引擎" });
  const editor = page.getByRole("textbox", { name: "描述你的游戏素材需求" });
  const game = page.locator("#games .pf-game").first();
  await expect(page.locator("#games .pf-game")).toHaveCount(3);
  await expect(game).toHaveAttribute("href", "/PixelForge/games/yimu-xiantian");
  const cover = game.locator("img");
  const useTemplate = page.getByRole("button", { name: "农场经营 RPG", exact: true });
  const genre = page.getByRole("button", { name: "经典像素 RPG", exact: true });

  await expect(root).toHaveClass(/seen-pf-hero-settle/);
  await page.getByRole("button", { name: "生成设置" }).click();
  await expect(engine).toHaveText("自动选择");
  await engine.press("ArrowDown");
  await expect(page.getByRole("listbox", { name: "像素引擎" })).toBeVisible();
  await expect(root).not.toHaveClass(/seen-pf-engine-reveal/);
  await page.keyboard.press("Escape");
  if (isMobile) await engine.tap();
  else await engine.click();
  await expect(root).toHaveClass(/seen-pf-engine-reveal/);
  await page.keyboard.press("Escape");

  if (isMobile) {
    await expect(cover).toHaveCSS("transition-duration", "0s");
    await game.scrollIntoViewIfNeeded();
  } else {
    await cover.hover();
    await expect(cover).toHaveCSS("transform", /^matrix\(1\.03,/);
  }
  await page.screenshot({ path: info.outputPath("home-game-motion.png") });
  if (isMobile) await useTemplate.tap();
  else await useTemplate.click();
  await expect(editor).toHaveValue(/俯视像素农场地图/);
  await expect(root).toHaveClass(/seen-pf-template-pulse/);
  await expectNoHorizontalOverflow(page);

  // A reload must not replay the hero even without the session marker.
  await page.evaluate(() => sessionStorage.removeItem("pixelforge:home-hero-intro"));
  await page.reload();
  await page.getByRole("button", { name: "生成设置" }).click();
  await expect(engine).toHaveText("自动选择");
  await expect(root).not.toHaveClass(/seen-pf-hero-settle/);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await page.getByRole("button", { name: "生成设置" }).click();
  await expect(engine).toHaveText("自动选择");
  if (isMobile) await engine.tap();
  else await engine.click();
  await expect(page.getByRole("listbox", { name: "像素引擎" })).toHaveCSS("animation-name", "none");
  await page.keyboard.press("Escape");
  if (isMobile) await genre.tap();
  else await genre.click();
  await expect(editor).toHaveValue(/旅法师/);
  await expect(page.locator(".pf-brief-template-pulse")).toHaveCSS("animation-name", "none");
  await expect(cover).toHaveCSS("transition-duration", "0s");
  await expect(root).not.toHaveClass(/seen-pf-hero-settle/);
});

test("整项目规划自动预检并一次确认全部生产任务", async ({ page }) => {
  const draftBatchId = "bat_complete";
  const planId = "apn_complete";
  const project = { ...recentProject, id: createdProjectId, name: "完整项目" };
  const full = { ...plan, projectScope: { assetCount: 12, requiredVariants: 29, planningGroups: 2 } };
  const source = { planId, plan: full, prompt: "完整项目素材清单", model: null };
  const base = `**/api/v1/projects/${project.id}/generation`;
  let submitted = false;
  let manualPreflights = 0;
  await page.route(base + "/asset-plans", route => {
    submitted = true;
    return route.fulfill({ status: 201, json: { planId, draftBatchId } });
  });
  await page.route(base + "/workspace-summary**", route => route.fulfill({
    json: fixtureSummary(project, submitted ? { latest: source, plan: { planId, plan: full, locale: "zh-CN" }, draftBatchId } : {}),
  }));
  await page.route(base + "/batches", route => { manualPreflights++; return route.fallback(); });
  await page.route(base + "/batches/" + draftBatchId + "/preview", route => route.fulfill({
    json: { id: draftBatchId, digest: full.digest, state: "draft", snapshot: {
      logical: plan.slots.map(slot => ({ id: slot.id, slot, automatic: false })),
      chunks: [{}, {}, {}], reservedModelRuns: 30, reservedBytes: 1_048_576,
    } },
  }));
  await page.route(base + "/batches/" + draftBatchId + "/confirm", route => route.fulfill({ status: 202, json: { id: draftBatchId } }));
  await page.getByRole("textbox", { name: "描述你的游戏素材需求" }).fill(source.prompt);
  await page.getByRole("button", { name: "创建项目" }).click();
  await expect(page.getByText(/已规划 12 项素材、29 个必需变体/)).toBeVisible();
  const confirm = page.getByRole("button", { name: "确认范围并生成" });
  await expect(confirm).toBeVisible();
  await page.reload();
  await expect(confirm).toBeVisible();
  const submission = page.waitForRequest(request => request.url().endsWith(`/batches/${draftBatchId}/confirm`));
  await confirm.click();
  expect((await submission).postDataJSON()).toEqual({ digest: full.digest });
  await expect(page).toHaveURL(/\/production\?batchId=bat_complete/);
  expect(manualPreflights).toBe(0);
});

test("首页提交十四项清单直接排队两组，刷新后保留素材进度", async ({ page }, info) => {
  const project = { ...recentProject, id: createdProjectId, name: "雷雨遗迹" };
  const list = Array.from({ length: 14 }, (_, index) => `素材 ${index + 1}｜32×32 像素道具`).join("\n");
  const posts: string[] = [];
  page.on("request", request => {
    if (request.method() === "POST") posts.push(new URL(request.url()).pathname);
  });
  await page.route("**/api/v1/projects/launch", route => {
    expect(route.request().headers()["idempotency-key"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(route.request().postDataJSON().brief).toEqual({ prompt: list, locale: "zh-CN" });
    return route.fulfill({ status: 201, json: { project, autoProduction: true } });
  });
  await page.route(/\/release(?:\?group=\d+)?$/, route => {
    const counts = { expected: 14, planned: 0, generated: 0, accepted: 0, blocked: 0, rework: 0 };
    const group = { ...counts, planId: null, batchId: null, batchState: null, exportId: null, state: "queued", error: null, canRetryPlanning: false };
    const number = Number(new URL(route.request().url()).searchParams.get("group") ?? 1);
    return route.fulfill({ json: { autoRun: true, counts,
      groups: [{ ...group, number: 1, expected: 12 }, { ...group, number: 2, expected: 2 }],
      detail: { number, items: [{ key: "release-" + number, name: number === 2 ? "素材 14" : "素材 1",
        required: 0, generated: 0, accepted: 0, blocked: false, rework: false }] },
    } });
  });
  await page.getByRole("textbox", { name: "描述你的游戏素材需求" }).fill(list);
  await page.getByRole("button", { name: "创建项目" }).click();
  await expect(page).toHaveURL(/\/scope\?view=inventory$/);
  await expect(page.getByRole("region", { name: "Agent 工作台" })).toBeVisible();
  await page.locator(".ws-inventory").click();
  await expect(page.getByRole("progressbar", { name: "全清单生成进度" })).toHaveAttribute("max", "14");
  await expect(page.getByRole("button", { name: "确认范围并生成" })).toHaveCount(0);
  await page.reload();
  await page.locator(".ws-inventory").click();
  await page.getByRole("combobox", { name: "发行分组" }).selectOption("2");
  await expect(page.getByText("素材 14", { exact: true })).toBeVisible();
  expect(posts).toEqual(["/api/v1/projects/launch"]);
  await expectNoHorizontalOverflow(page);
  await info.attach("首页完整清单进度", { body: await page.screenshot(), contentType: "image/png" });
});

test("工作区导航、项目检索和语言切换", async ({ page, isMobile }, testInfo) => {
  const prompt = page.getByRole("textbox", { name: "描述你的游戏素材需求" });
  const search = page.getByRole("searchbox", { name: "搜索项目或游戏…" });
  const menu = page.getByRole("button", { name: "菜单" });
  const navigation = page.getByRole("navigation", { name: "本地工作区" });
  const sidebar = page.locator(".pf-sidebar");
  const toolbar = page.locator(".pf-toolbar");
  await expect(prompt).toHaveValue("");
  await expect(page.getByRole("button", { name: "创建项目" })).toBeDisabled();
  await expectNoHorizontalOverflow(page);
  await expect(sidebar).toHaveCSS("border-top-left-radius", "12px");
  await expect(toolbar).toHaveCSS("border-top-left-radius", "12px");
  const sidebarBox = (await sidebar.boundingBox())!;
  const toolbarBox = (await toolbar.boundingBox())!;
  expect(isMobile ? toolbarBox.y - sidebarBox.y - sidebarBox.height
    : toolbarBox.x - sidebarBox.x - sidebarBox.width).toBeGreaterThanOrEqual(8);

  await page.locator(".pf-language-select").selectOption("en");
  await expect(page.getByRole("textbox", { name: "Describe your game assets" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Describe your game assets" })).toBeVisible();
  await expect(page.locator("#workspace-navigation a")).toHaveText(["Home", "Projects", "Asset library", "MCP Integration", "Models and Agent"]);
  await page.locator(".pf-language-select").selectOption("zh-CN");
  await expect(prompt).toBeVisible();

  if (isMobile) {
    await expect(page.getByRole("button", { name: "收起侧边栏" })).toBeHidden();
    await expect(navigation).toBeHidden();
    await menu.tap();
    await expect(menu).toHaveAttribute("aria-expanded", "true");
  } else {
    await expect(menu).toBeHidden();
    await page.keyboard.press("Control+k");
    await expect(search).toBeFocused();
    const collapse = page.getByRole("button", { name: "收起侧边栏" });
    await expect(collapse).toHaveAttribute("aria-expanded", "true");
    await collapse.press("Enter");
    await expect(page.getByRole("button", { name: "展开侧边栏" })).toHaveAttribute("aria-expanded", "false");
    await expect(sidebar).toHaveCSS("width", "82px");
  }
  await expect(navigation.getByRole("link")).toHaveText(["首页", "项目", "资产库", "MCP 接入", "模型与 Agent"]);
  await testInfo.attach("侧边栏菜单", { body: await page.screenshot(), contentType: "image/png" });
  await navigation.getByRole("link", { name: "项目", exact: true }).click();
  await expect(page).toHaveURL(/\/studio$/);
  await expect(page.getByRole("heading", { name: "项目", exact: true })).toBeVisible();
  await expect(prompt).toHaveCount(0);
  if (isMobile) {
    await expect(menu).toHaveAttribute("aria-expanded", "false");
  } else {
    await page.reload();
    const expand = page.getByRole("button", { name: "展开侧边栏" });
    await expect(expand).toHaveAttribute("aria-expanded", "false");
    await expand.click();
    await expect(page.getByRole("button", { name: "收起侧边栏" })).toHaveAttribute("aria-expanded", "true");
  }
  await expectNoHorizontalOverflow(page);

  const projectSearch = page.getByRole("searchbox", { name: "搜索项目…" });
  await projectSearch.fill("无此项目");
  await expect(page.getByText("匹配项目 0 个")).toBeVisible();
  await page.getByRole("button", { name: "清除搜索" }).click();
  await expect(projectSearch).toHaveValue("");
  await projectSearch.fill(recentProject.name);
  await projectSearch.press("Enter");
  await expect(page).toHaveURL(/\/studio$/);
  await expect(page.getByRole("link", { name: new RegExp(recentProject.name) })).toBeVisible();
  await expect(page.getByRole("link", { name: /海岛航线/ })).toHaveCount(0);
  await page.getByRole("link", { name: new RegExp(recentProject.name) }).click();
  await expect(page).toHaveURL(new RegExp(`/studio/projects/${recentProject.id}/overview$`));
  await expect(page.getByRole("heading", { name: recentProject.name })).toBeVisible();
});

test("进入项目自动收起侧边栏，手动展开仅对本次项目访问有效", async ({ page, isMobile }, info) => {
  const project = page.getByRole("link", { name: new RegExp(recentProject.name) });
  const menu = page.getByRole("button", { name: "菜单", exact: true });
  const navigation = page.getByRole("navigation", { name: "本地工作区" });
  const expand = page.getByRole("button", { name: "展开侧边栏" });
  const collapse = page.getByRole("button", { name: "收起侧边栏" });
  const root = "/studio/projects/" + recentProject.id;
  await project.click();
  await expect(page).toHaveURL(new RegExp(root + "/overview"));
  await expect(page.getByRole("heading", { name: recentProject.name })).toBeVisible();
  if (isMobile) {
    await expect(menu).toHaveAttribute("aria-expanded", "false");
    await expect(navigation).toBeHidden();
  } else {
    await expect(expand).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator(".pf-sidebar")).toHaveCSS("width", "82px");
  }
  await expectNoHorizontalOverflow(page);
  await page.screenshot({ path: info.outputPath("sidebar-detail.png") });
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect(page.locator(".pf-sidebar")).toBeInViewport();
  await page.screenshot({ path: info.outputPath("sidebar-detail-scroll.png") });
  if (isMobile) {
    await menu.tap();
    await expect(navigation).toBeVisible();
  } else {
    await expand.press("Enter");
    await page.getByRole("navigation", { name: "项目导航" }).getByRole("link", { name: "范围" }).click();
    await expect(page).toHaveURL(new RegExp(root + "/scope"));
    await expect(collapse).toHaveAttribute("aria-expanded", "true");
    await page.getByRole("navigation", { name: "项目视图" }).getByRole("link", { name: "Agent 工作台" }).click();
    await expect(page).toHaveURL(new RegExp(root + "/agent"));
    await expect(collapse).toHaveAttribute("aria-expanded", "true");
    await collapse.click();
  }
  await navigation.getByRole("link", { name: "首页", exact: true }).click();
  await expect(page).toHaveURL("/");
  if (isMobile) {
    await expect(menu).toHaveAttribute("aria-expanded", "false");
  } else {
    await collapse.click();
    await project.click();
    await expect(page).toHaveURL(new RegExp(root + "/overview"));
    await expand.click();
    await expect(collapse).toBeVisible();
    await page.reload();
    await expect(expand).toHaveAttribute("aria-expanded", "false");
    await expand.click();
    await navigation.getByRole("link", { name: "首页", exact: true }).click();
    await expect(page).toHaveURL("/");
    await expect(expand).toHaveAttribute("aria-expanded", "false");
  }
});

test("查看全部项目打开卡片列表，项目卡片可以进入详情", async ({ page, isMobile }, testInfo) => {
  const projects = Array.from({ length: 6 }, (_, index) => ({
    ...recentProject, id: `prj_card${index}`, name: `测试项目 ${index + 1}`,
    assetCount: index === 0 ? 2 : 0,
  }));
  await page.route("**/api/v1/projects", route => route.fulfill({ json: { projects } }));
  await page.reload();
  const recent = page.getByRole("region", { name: "最近项目" });
  await expect(recent.getByRole("link", { name: /打开项目/ })).toHaveCount(4);
  await recent.getByRole("link", { name: "查看全部项目" }).click();
  await expect(page).toHaveURL(/\/studio$/);
  const listing = page.getByRole("region", { name: "项目", exact: true });
  await expect(listing.getByRole("link", { name: /打开项目/ })).toHaveCount(projects.length);
  await expect(listing.getByRole("link", { name: /测试项目 1/ })).toHaveText(/2 个资产/);
  await expect(listing.getByRole("link", { name: /测试项目 1/ })).toHaveAttribute("href", "/studio/projects/prj_card0/overview");
  if (isMobile) {
    const first = listing.locator(".pf-project-tile").first();
    const image = await first.locator(".pf-card-art").boundingBox();
    const edit = await first.getByRole("button", { name: /编辑项目/ }).boundingBox();
    expect(edit!.y).toBeGreaterThanOrEqual(image!.y + image!.height);
    expect(edit!.height).toBeGreaterThanOrEqual(44);
  }
  await expectNoHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath("project-cards.png") });
  await listing.getByRole("link", { name: /测试项目 6/ }).click();
  await expect(page).toHaveURL(/\/studio\/projects\/prj_card5\/overview$/);
  const navigation = page.getByRole("navigation", { name: "本地工作区" });
  if (isMobile) await page.getByRole("button", { name: "菜单" }).tap();
  await navigation.getByRole("link", { name: "项目", exact: true }).click();
  await expect(page).toHaveURL(/\/studio$/);
});

test("页面滚动时显示滑块，停止滚动后隐藏", async ({page}, testInfo) => {
  const bar = page.locator(".os-scrollbar-vertical");
  await expect(bar).toHaveCSS("opacity","0");
  await expect(bar.locator(".os-scrollbar-track")).toHaveCSS("background-color","rgba(0, 0, 0, 0)");
  const opacity = await bar.evaluate(element => new Promise<string>(resolve => {
    window.addEventListener("scroll", () => resolve(getComputedStyle(element).opacity), {once:true});
    window.scrollTo(0, document.documentElement.scrollHeight);
  }));
  expect(opacity).toBe("1");
  await expect(bar).toHaveCSS("opacity","0");
  await page.screenshot({path:testInfo.outputPath("scroll-end.png"),scale:"css"});
});

test("整页与嵌套滚动区各自在最后一次滚动 200ms 后隐藏，轨道透明且无箭头", async ({page}) => {
  await expect(page.locator(".os-scrollbar-vertical")).toBeAttached();
  const time = new Date("2026-01-01T00:00:00Z");
  await page.clock.install({time});
  await page.clock.pauseAt(new Date(time.getTime()+10000));
  const styles = await page.evaluate(() => {
    const panel = document.createElement("div");
    panel.className = "pf-detail-matrix-scroll";
    panel.id = "scroll-test";
    panel.style.cssText = "position:fixed;inset:0 auto auto 0;width:100px;height:100px;overflow:auto";
    const field = document.createElement("textarea");
    field.style.width = "250px";
    field.value = "line\n".repeat(30);
    panel.append(field);
    document.body.append(panel);
    return [panel,field].map(node => [
      getComputedStyle(node,"::-webkit-scrollbar-button").display,
      getComputedStyle(node,"::-webkit-scrollbar-track").backgroundColor,
      getComputedStyle(node,"::-webkit-scrollbar-thumb").backgroundColor,
    ]);
  });
  for (const style of styles) expect(style).toEqual(["none","rgba(0, 0, 0, 0)","rgba(0, 0, 0, 0)"]);
  const state = () => page.evaluate(() => [
    getComputedStyle(document.querySelector(".os-scrollbar-vertical")!).opacity,
    ...["#scroll-test","#scroll-test textarea"].map(selector =>
      getComputedStyle(document.querySelector(selector)!).getPropertyValue("--native-scroll-thumb").trim() !== "transparent"),
  ]);
  await page.evaluate(() => {
    document.dispatchEvent(new Event("scroll"));
    document.querySelector("#scroll-test")!.dispatchEvent(new Event("scroll"));
  });
  expect(await state()).toEqual(["1",true,false]);
  await page.clock.fastForward(150);
  await page.evaluate(() => {
    document.querySelector("#scroll-test")!.dispatchEvent(new Event("scroll"));
    document.querySelector("#scroll-test textarea")!.dispatchEvent(new Event("scroll"));
  });
  await page.clock.fastForward(50);
  expect(await state()).toEqual(["0",true,true]);
  await page.clock.fastForward(149);
  expect(await state()).toEqual(["0",true,true]);
  await page.clock.fastForward(1);
  expect(await state()).toEqual(["0",false,false]);
});

test("需求、变体选择、生成质检、预览和下载", async ({ page }, testInfo) => {
  let finishPlan!: () => void;
  const delayedPlan = new Promise<void>(resolve => { finishPlan = resolve; });
  await page.route("**/generation/asset-plans", async route => {
    await delayedPlan;
    await route.fallback();
  });
  const longBrief = brief + "\n" + "请保持透明背景、统一光源和角色落点。\n".repeat(500) + "最后核对所有产物的修订。";
  const editor = page.getByRole("textbox", { name: "描述你的游戏素材需求" });
  await editor.fill(longBrief);
  await expect(editor).toHaveValue(longBrief);
  await expectNoHorizontalOverflow(page);
  await testInfo.attach("首页长需求编辑器", { body: await page.screenshot(), contentType: "image/png" });
  const planRequest = page.waitForRequest(request => request.url().endsWith("/generation/asset-plans") && request.method() === "POST");
  await page.getByRole("button", { name: "创建项目" }).click();
  expect((await planRequest).postDataJSON()).toMatchObject({ prompt: longBrief, locale: "zh-CN" });
  try {
    await expect(page).toHaveURL(new RegExp(`/studio/projects/${createdProjectId}/scope$`));
    await expect(page.getByRole("status",{ name: "正在规划资产与变体" })).toBeVisible();
    await expect(page.getByRole("button", { name: "预检范围" })).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await testInfo.attach("项目详情等待规划", { body: await page.screenshot(), contentType: "image/png" });
  } finally {
    finishPlan();
  }
  await expect(page.getByRole("heading", { name: "产出范围" })).toBeVisible();

  const required = page.getByRole("checkbox", { name: new RegExp(variants[0].label) });
  const optional = page.getByRole("checkbox", { name: new RegExp(variants[1].label) });
  const generate = page.getByRole("button", { name: "预检范围" });
  await expect(required).toBeChecked();
  await expect(optional).not.toBeChecked();
  await required.uncheck();
  await expect(generate).toBeDisabled();
  await required.check();
  await optional.check();

  const runRequest = page.waitForRequest(request => request.url().endsWith("/generation/batches") && request.method() === "POST");
  await generate.click();
  expect((await runRequest).postDataJSON()).toEqual({ selections: [expectedSubmission] });
  await page.getByRole("button", { name: "确认范围并生成" }).click();
  await expect(page).toHaveURL(/\/production\?batchId=/);
  if(test.info().project.name.includes("mobile"))await page.getByText("详情",{exact:true}).click();
  await page.getByRole("link", { name: "验收已生成素材" }).click();
  await expect(page).toHaveURL(/\/review\?batchId=/);
  await page.getByRole("button", { name: /铜边宝箱.*打开状态/ }).click();
  await expect(page.locator("#quality").getByText("未发现阻断问题")).toBeVisible();
  const image = page.getByRole("img", { name: "铜边宝箱 · 打开状态" });
  await expect(image).toBeVisible();
  await expect(page.getByRole("button", { name: "下载 GIF 动画" })).toHaveCount(0);
  await expect.poll(() => image.evaluate(el => (el as HTMLImageElement).naturalWidth)).toBe(16);
  await expectNoHorizontalOverflow(page);

  await page.getByRole("link", { name: "进入交付" }).click();
  await expect(page).toHaveURL(/\/delivery\?.*revisionId=rev_open/);
  const format = page.getByRole("group", { name: "图片格式" });
  await format.getByRole("radio", { name: "JPEG" }).check();
  await expect(page.getByLabel("JPEG 背景")).toBeVisible();
  await format.getByRole("radio", { name: "SVG" }).check();
  await expect(page.getByLabel("JPEG 背景")).toHaveCount(0);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "下载图片" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("pixelforge-rev_open.svg");
  expect(await file.failure()).toBeNull();
});

test("动画详情区分 GIF 播放文件、精灵图集和动画数据", async ({ page, isMobile }, testInfo) => {
  const project = recentProject.id;
  await page.route("**/generation/workspace-summary?*", route => route.fulfill({ json: fixtureSummary(recentProject, {
    variants: [{ id: "circle:sequence", planId: "apn_animation", slot: { ...plan.slots[0],
      spec: { ...plan.slots[0].spec, name: "修复法阵", form: "clip", profile: "effect" } }, status: "passed",
      artifact: { assetId: "ast_animation", revisionId: "rev_animation", sha256: "a".repeat(64), bytes: 120,
        fileId: "fil_animation", title: "修复法阵 · 完整序列", width: 32, height: 16,
        metadataFileId: "fil_timing", preview: { kind: "animation", playback: "once", frames: [
          { name: "first", rect: [0, 0, 16, 16], durationMs: 40 },
          { name: "second", rect: [16, 0, 16, 16], durationMs: 60 },
        ] } }, runId: null, error: null, originalRevisionId: "rev_animation", hasCandidate: false, automatic: false }],
    totals: { planned: 1, generated: 1, passed: 1, pending: 0, failed: 0 }, next: "delivery",
  }) }));
  await page.route("**/media/fil_animation", route => route.fulfill({
    contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"),
  }));
  await page.route("**/media/fil_animation/download?*", route => {
    expect(new URL(route.request().url()).searchParams.get("format")).toBe("gif");
    return route.fulfill({ contentType: "image/gif", body: Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64") });
  });
  await page.goto(`/studio?project=${project}#download`);
  await expect(page).toHaveURL(/\/delivery$/);
  const detail = page.getByRole("heading", { name: "输出配置" }).locator("xpath=../..");
  await expect(detail).toContainText("单帧尺寸");
  await expect(detail).toContainText("精灵图集尺寸");
  await expect(detail).toContainText("总时长");
  await expect(detail).toContainText("100 ms");
  await expect(detail.getByRole("group", { name: "精灵图集格式" })).toBeVisible();
  await expect(detail.getByRole("button", { name: "下载精灵图集" })).toBeVisible();
  await expect(detail.getByRole("link", { name: "下载动画数据（JSON）" })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await detail.scrollIntoViewIfNeeded();
  await testInfo.attach("动画素材下载", { body: await page.screenshot(), contentType: "image/png" });
  const downloadEvent = page.waitForEvent("download");
  const gif = detail.getByRole("button", { name: "下载 GIF 动画" });
  if (isMobile) await gif.tap();
  else await gif.click();
  const file = await downloadEvent;
  expect(file.suggestedFilename()).toBe("pixelforge-rev_animation.gif");
  expect(await file.failure()).toBeNull();
});

test("模型未就绪时可以访问设置并在原项目重试", async ({ page }) => {
  await page.route("**/generation/asset-plans", route =>
    route.fulfill({ status: 422, json: { code: "capability_missing" } }), { times: 1 });
  await page.getByRole("textbox", { name: "描述你的游戏素材需求" }).fill(brief);
  await page.getByRole("button", { name: "创建项目" }).click();
  await expect(page.getByRole("link", { name: "配置模型与 Agent" })).toHaveAttribute("href", "/settings");
  await page.getByRole("button", { name: "重新规划", exact: true }).click();
  await expect(page.getByRole("button", { name: "预检范围" })).toBeEnabled();
});

test("更新需求直接进入详情，规划失败可在原项目重试", async ({ page }) => {
  const prompt = page.getByRole("textbox", { name: "描述你的游戏素材需求" });
  await prompt.fill(brief);
  await page.getByRole("button", { name: "创建项目" }).click();
  await expect(page.getByRole("button", { name: "预检范围" })).toBeVisible();
  await page.getByRole("link", { name: "在首页修改需求", exact: true }).click();
  await expect(prompt).toHaveValue(brief);
  await expect(page.getByText(/^正在修改/)).toHaveCount(0);
  await expect(page.getByTitle("取消修改").getByRole("button", { name: "取消修改" })).toBeEnabled();
  const revision = brief + "，加入两道魔法光纹";
  await prompt.fill(revision);
  const submissions: unknown[] = [];
  await page.route("**/generation/asset-plans", route => {
    submissions.push(route.request().postDataJSON());
    return submissions.length === 1
      ? route.fulfill({ status: 422, json: { code: "provider_rejected" } })
      : route.fallback();
  });
  await page.getByTitle("更新资产计划").getByRole("button", { name: "更新资产计划" }).click();
  await expect(page).toHaveURL(new RegExp(`/studio/projects/${createdProjectId}/scope$`));
  await expect(page.getByRole("alert").filter({ hasText: "AI 未能给出可绘制的方案" })).toBeVisible();
  await expect(page.getByRole("button", { name: "预检范围" })).toHaveCount(0);
  await page.getByRole("button", { name: "重新规划", exact: true }).click();
  await expect(page.getByRole("button", { name: "预检范围" })).toBeEnabled();
  expect(submissions).toHaveLength(2);
  expect(submissions[0]).toMatchObject({ prompt: revision, previousPlanId: expectedSubmission.planId });
  expect(submissions[1]).toEqual(submissions[0]);
});

test("质检可筛选真实响应中的问题，并确认只修复该变体", async ({ page }) => {
  const status = "**/generation/asset-runs/job_browserchest";
  const repairUrl = "/api/v1/projects/" + createdProjectId + "/generation/asset-runs/job_repair";
  await page.route(status + "/qa", route => route.fulfill({ json: {
    state: "failed",
    slots: [],
    findings: [{ version: 1, code: "generation_failed", severity: "blocking", slotId: "chest:open",
      profile: "prop", evidence: { details: { reason: "horizontal_autotile_seam" } } }],
  } }));
  await page.route(status + "/repair-plan", route => {
    expect(route.request().postDataJSON()).toEqual({ slotIds: ["chest:open"] });
    return route.fulfill({ json: {
      submission: { ...expectedSubmission, slotIds: ["chest:open"] }, affected: ["chest:open"],
      budget: { maxModelRuns: 2, maxVariants: 3, maxOutputBytes: 1024 }, requiresChargeConfirmation: false,
    } });
  });
  await page.route(status + "/repairs", route => {
    expect(route.request().headers()["idempotency-key"]).toBeTruthy();
    expect(route.request().postDataJSON()).toEqual({ slotIds: ["chest:open"], acknowledgePossibleCharge: false });
    return route.fulfill({ status: 202, json: { jobId: "job_repair", statusUrl: repairUrl } });
  });
  await page.route("**" + repairUrl, route => route.fulfill({ json: { planId: expectedSubmission.planId, slots: [], job: {
    id: "job_repair", state: "running", stage: "process", actions: { canRetry: false, canCancel: true },
  } } }));
  await page.getByRole("textbox", { name: "描述你的游戏素材需求" }).fill(brief);
  await page.getByRole("button", { name: "创建项目" }).click();
  await page.getByRole("checkbox", { name: "铜边宝箱 · " + variants[1].label, exact: true }).check();
  await page.getByRole("button", { name: "预检范围" }).click();
  await page.getByRole("button", { name: "确认范围并生成" }).click();
  if(test.info().project.name.includes("mobile"))await page.getByText("详情",{exact:true}).click();
  await page.getByRole("link", { name: "验收已生成素材" }).click();
  await expect(page).toHaveURL(/\/review\?batchId=/);
  await page.locator(".pw-review-list").getByRole("button", { name: /铜边宝箱.*打开状态/ }).click();
  const details = page.locator("#quality");
  await expect(details.getByText("瓦片接缝不连续")).toBeVisible();
  await details.getByRole("button", { name: "修复此变体" }).click();
  await expect(details.getByText("将更新的变体 1")).toBeVisible();
  await details.getByRole("button", { name: "确认并开始修复" }).click();
  await expect(page).toHaveURL(/runId=job_repair/);
  await expectNoHorizontalOverflow(page);
});

test("英文生成需求保留在编辑页，项目页头显示本地化摘要", async ({ page, isMobile }) => {
  const englishBrief = "Create one editable OpenBone character rig with an east-facing wave.";
  const prompt = page.getByRole("textbox", { name: "描述你的游戏素材需求" });
  await prompt.fill(englishBrief);
  await page.getByRole("button", { name: "创建项目" }).click();
  await expect(page.getByRole("heading", { name: "产出范围" })).toBeVisible();
  await page.locator(".pf-language-select").selectOption("en");
  await expect(page.getByRole("heading", { name: "Production scope" })).toBeVisible();
  await page.getByRole("button", { name: "Workflow tools", exact: true }).click();
  const tools = page.getByRole("dialog", { name: "Workflow tools" });
  await tools.getByRole("link", { name: "Scope", exact: true }).click();
  await expect(tools).toBeHidden();
  await expect(page.getByRole("link", { name: "Scope", exact: true })).toHaveAttribute("aria-current", "page");
  await page.getByRole("link", { name: "Agent Workbench", exact: true }).click();
  await expect(page.locator(".pf-studio-lab")).toBeVisible();
  await page.getByRole("link",{name:"Review plan",exact:true}).click();
  await expect(page.getByRole("heading", { name: "Production scope" })).toBeVisible();
  await page.locator(".pf-language-select").selectOption("zh-CN");
  await page.getByRole("link", { name: "在首页修改需求" }).click();
  await expect(prompt).toHaveValue(englishBrief);
});

test("项目执行日志可筛选、查看追踪详情和切换运行诊断", async ({ page, isMobile }) => {
  const traceId = "a".repeat(32);
  const entry = {
    id: 45, version: 1, occurredAt: "2026-01-01T12:00:00Z", traceId, projectId: recentProject.id,
    source: "worker", level: "info", name: "slot.render", durationMs: 82, attributes: { outcome: "ok" },
  };
  await page.route("**/api/v1/projects/*/logs?**", route => {
    const query = new URL(route.request().url()).searchParams;
    return route.fulfill({ json: {
      entries: query.get("level") === "error" ? [] : query.has("before") ? [{ ...entry, id: 44, name: "job.started" }] : [entry],
      nextBefore: query.has("before") || query.get("level") === "error" ? null : entry.id,
    } });
  });
  await page.route("**/api/v1/diagnostics/logs?**", route => route.fulfill({ json: { entries: [], nextBefore: null } }));
  await page.route("**/api/v1/diagnostics", route => route.fulfill({ json: {
    worker: { active: 1, online: true }, queue: { queued: 0, running: 1 },
    recent: { errors: 3, jobs: { p95Ms: 82 }, api: { p95Ms: 10 }, model: { p95Ms: null } }, signals: [],
  } }));
  await page.getByRole("link", { name: new RegExp(recentProject.name) }).click();
  await page.getByRole("navigation", { name: "项目导航" }).getByRole("link", { name: "生产", exact: true }).click();
  await page.getByRole("link", { name: "执行日志", exact: true }).click();
  await expect(page.getByRole("heading", { name: "项目执行日志" })).toBeVisible();
  await page.getByText("渲染素材", { exact: true }).click();
  await expect(page.getByRole("link", { name: traceId, exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await page.getByRole("link", { name: "下一页" }).click();
  await expect(page.getByText("Worker 领取任务", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "返回最新" }).click();
  await expect(page.getByText("渲染素材", { exact: true })).toBeVisible({ timeout: 15_000 });
  const level = page.getByRole("combobox", { name: "级别" });
  if (isMobile) await level.tap();
  else await level.click();
  await expect(page.getByRole("listbox")).toBeVisible({ timeout: 10_000 });
  await page.getByRole("option", { name: "错误", exact: true }).click();
  await page.getByRole("button", { name: "应用筛选" }).click();
  await expect(page).toHaveURL(/level=error/);
  await expect(page.getByText("没有符合条件的日志。")).toBeVisible();
  await page.getByRole("link", { name: "清除筛选" }).click();
  await expect(page.getByText("渲染素材", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "返回项目" }).click();
  await expect(page.getByRole("heading", { name: recentProject.name, exact: true })).toBeVisible();
  await page.getByRole("navigation", { name: "项目导航" }).getByRole("link", { name: "生产", exact: true }).click();
  await page.getByRole("link", { name: "执行日志", exact: true }).click();
  await page.getByRole("link", { name: "运行诊断", exact: true }).click();
  await expect(page.getByText("活跃 Worker", { exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});


test("删除长列表中段的项目后保留滚动位置", async ({ page }, info) => {
  const projects = Array.from({ length: 40 }, (_, i) => ({
    ...recentProject, id: "prj_scroll" + i, name: "山谷项目 " + i,
  }));
  await page.route("**/api/v1/projects", r => r.fulfill({ json: { projects, canManage: true } }));
  await page.route("**/api/v1/projects/prj_scroll20", r => r.fulfill({ json: { deleted: true } }));
  await page.goto("/studio");
  const remove = page.getByRole("button", { name: "删除项目 · 山谷项目 20", exact: true });
  await remove.evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
  const top = await page.evaluate(() => window.scrollY);
  expect(top).toBeGreaterThan(300);
  await remove.click();
  await page.getByRole("dialog").getByRole("button", { name: "永久删除", exact: true }).click();
  await expect(remove).toHaveCount(0);
  await expect(page.getByRole("button", { name: "删除项目 · 山谷项目 21" })).toBeInViewport();
  await page.screenshot({ path: info.outputPath("after-delete.png"), scale: "css" });
  expect(Math.abs(await page.evaluate(() => window.scrollY) - top)).toBeLessThanOrEqual(1);
});

test("在项目卡片编辑名称，取消或确认永久删除", async ({ page }, testInfo) => {
  let projects = [{ ...recentProject, name: "渡口原画" }];
  let deletes = 0;
  await page.route("**/api/v1/projects", r => r.fulfill({ json: { projects, canManage: true } }));
  await page.route("**/api/v1/projects/" + recentProject.id, async r => {
    const body = r.request().postDataJSON();
    expect(body.expectedName).toBe(projects[0]!.name);
    if (r.request().method() === "PATCH") {
      projects = [{ ...projects[0]!, name: body.name }];
      await r.fulfill({ json: { project: projects[0] } });
    } else {
      expect(r.request().method()).toBe("DELETE");
      deletes++;
      if (deletes === 1) { await r.fulfill({ status: 409, json: { code: "project_busy" } }); return; }
      projects = [];
      await r.fulfill({ json: { deleted: true } });
    }
  });
  await page.goto("/studio");
  await page.getByRole("button", { name: "编辑项目 · 渡口原画" }).click();
  const modal = page.getByRole("dialog");
  await modal.getByLabel("项目名称").fill("溪岸图集");
  await modal.getByRole("button", { name: "保存名称" }).click();
  await expect(page.getByRole("link", { name: /溪岸图集/ })).toBeVisible();
  await page.reload();
  const remove = page.getByRole("button", { name: "删除项目 · 溪岸图集" });
  await expect(remove).toBeVisible();
  await testInfo.attach("项目操作入口", { body: await page.screenshot(), contentType: "image/png" });
  await remove.click();
  await expect(modal.getByRole("button", { name: "取消" })).toBeFocused();
  await modal.getByRole("button", { name: "取消" }).click();
  expect(deletes).toBe(0);
  await remove.click();
  await testInfo.attach("永久删除确认", { body: await page.screenshot(), contentType: "image/png" });
  const confirm = modal.getByRole("button", { name: "永久删除", exact: true });
  await confirm.click();
  await expect(modal.getByRole("alert")).toContainText("任务正在运行");
  await confirm.click();
  await expect(modal).toHaveCount(0);
  await expect(remove).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "项目", exact: true })).toBeFocused();
  expect(deletes).toBe(2);
});

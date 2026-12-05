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

test("工作区导航、项目检索和语言切换", async ({ page, isMobile }, testInfo) => {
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
  await expect(page.locator("#workspace-navigation a")).toHaveText(["Home", "Projects", "Asset library", "MCP Integration", "Models and Agent"]);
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
  await expect(navigation.getByRole("link")).toHaveText(["首页", "项目", "资产库", "MCP 接入", "模型与 Agent"]);
  await testInfo.attach("侧边栏菜单", { body: await page.screenshot(), contentType: "image/png" });
  await navigation.getByRole("link", { name: "项目", exact: true }).click();
  await expect(page).toHaveURL(/\/studio$/);
  await expect(page.getByRole("heading", { name: "项目", exact: true })).toBeVisible();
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
  await expect(listing.getByRole("link", { name: /测试项目 1/ })).toHaveAttribute("href", "/studio?project=prj_card0#results");
  await expectNoHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath("project-cards.png") });
  await listing.getByRole("link", { name: /测试项目 6/ }).click();
  await expect(page).toHaveURL(/\/studio\?project=prj_card5$/);
  const navigation = page.getByRole("navigation", { name: "本地工作区" });
  if (isMobile) await page.getByRole("button", { name: "菜单" }).tap();
  await navigation.getByRole("link", { name: "项目", exact: true }).click();
  await expect(page).toHaveURL(/\/studio$/);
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

test("需求、变体选择、生成质检、预览和下载", async ({ page }, testInfo) => {
  let finishPlan!: () => void;
  const delayedPlan = new Promise<void>(resolve => { finishPlan = resolve; });
  await page.route("**/generation/asset-plans", async route => {
    await delayedPlan;
    await route.fallback();
  });
  await page.getByRole("textbox", { name: "描述你的游戏素材需求" }).fill(brief);
  const planRequest = page.waitForRequest(request => request.url().endsWith("/generation/asset-plans") && request.method() === "POST");
  await page.getByRole("button", { name: "创建项目" }).click();
  expect((await planRequest).postDataJSON()).toMatchObject({ prompt: brief, locale: "zh-CN" });
  try {
    await expect(page).toHaveURL(new RegExp(`/studio\\?project=${createdProjectId}#plan$`));
    await expect(page.getByRole("status").filter({ hasText: "正在规划资产与变体" })).toBeVisible();
    await expect(page.getByRole("button", { name: "生成所选变体" })).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await testInfo.attach("项目详情等待规划", { body: await page.screenshot(), contentType: "image/png" });
  } finally {
    finishPlan();
  }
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
  await page.getByRole("button", { name: /铜边宝箱 · 打开状态/ }).click();
  const image = page.getByRole("img", { name: "铜边宝箱 · 打开状态" });
  await expect(image).toBeVisible();
  await expect(page.getByRole("button", { name: "下载 GIF 动画" })).toHaveCount(0);
  await expect.poll(() => image.evaluate(el => (el as HTMLImageElement).naturalWidth)).toBe(16);
  await expectNoHorizontalOverflow(page);

  const format = page.getByRole("group", { name: "图片格式" });
  await format.getByRole("radio", { name: "JPEG" }).check();
  await expect(page.getByLabel("JPEG 背景")).toBeVisible();
  await format.getByRole("radio", { name: "SVG" }).check();
  await expect(page.getByLabel("JPEG 背景")).toHaveCount(0);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "下载图片" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("pixelforge-chest-open.svg");
  expect(await file.failure()).toBeNull();
});

test("动画详情区分 GIF 播放文件、精灵图集和动画数据", async ({ page, isMobile }, testInfo) => {
  const project = recentProject.id;
  const statusUrl = `/api/v1/projects/${project}/generation/asset-runs/job_animation`;
  await page.route(`**/api/v1/projects/${project}/generation/workspace`, route => route.fulfill({ json: {
    project: recentProject, plan: null, runs: [{ id: "job_animation", planId: null, statusUrl, state: "succeeded" }],
  } }));
  await page.route("**" + statusUrl, route => route.fulfill({ json: {
    job: { id: "job_animation", state: "succeeded", actions: {} }, slots: [{ id: "circle:sequence",
      name: "修复法阵", label: "完整序列", profile: "effect", effectStage: "sequence", artifact: {
        fileId: "fil_animation", title: "修复法阵 · 完整序列", width: 32, height: 16,
        metadataFileId: "fil_timing", preview: { kind: "animation", playback: "once", frames: [
          { name: "first", rect: [0, 0, 16, 16], durationMs: 40 },
          { name: "second", rect: [16, 0, 16, 16], durationMs: 60 },
        ] },
      },
    }],
  } }));
  await page.route("**" + statusUrl + "/qa", route => route.fulfill({ json: { slots: [], findings: [] } }));
  await page.route("**/media/fil_animation", route => route.fulfill({
    contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"),
  }));
  await page.route("**/media/fil_animation/download?*", route => {
    expect(new URL(route.request().url()).searchParams.get("format")).toBe("gif");
    return route.fulfill({ contentType: "image/gif", body: Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64") });
  });
  await page.goto(`/studio?project=${project}#results`);
  const detail = page.getByRole("region", { name: "素材详情" });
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
  expect(file.suggestedFilename()).toBe("pixelforge-circle-sequence.gif");
  expect(await file.failure()).toBeNull();
});

test("更新需求直接进入详情，规划失败可在原项目重试", async ({ page }) => {
  const prompt = page.getByRole("textbox", { name: "描述你的游戏素材需求" });
  await prompt.fill(brief);
  await page.getByRole("button", { name: "创建项目" }).click();
  await expect(page.getByRole("button", { name: "生成所选变体" })).toBeVisible();
  await page.getByRole("link", { name: "在首页修改需求", exact: true }).click();
  await expect(prompt).toHaveValue(brief);
  await expect(page.getByText(/^正在修改/)).toHaveCount(0);
  const revision = brief + "，加入两道魔法光纹";
  await prompt.fill(revision);
  const submissions: unknown[] = [];
  await page.route("**/generation/asset-plans", route => {
    submissions.push(route.request().postDataJSON());
    return submissions.length === 1
      ? route.fulfill({ status: 422, json: { code: "provider_rejected" } })
      : route.fallback();
  });
  await page.getByRole("button", { name: "更新资产计划" }).click();
  await expect(page).toHaveURL(new RegExp(`/studio\\?project=${createdProjectId}#plan$`));
  await expect(page.getByRole("alert").filter({ hasText: "AI 未能给出可绘制的方案" })).toBeVisible();
  await expect(page.getByRole("button", { name: "生成所选变体" })).toHaveCount(0);
  await page.getByRole("button", { name: "重新规划", exact: true }).click();
  await expect(page.getByRole("button", { name: "生成所选变体" })).toBeEnabled();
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
  await page.getByRole("checkbox", { name: variants[1].label, exact: true }).check();
  await page.getByRole("button", { name: "生成所选变体" }).click();
  await page.getByRole("button", { name: "待修复", exact: true }).click();
  const details = page.getByRole("region", { name: "质量详情" });
  await expect(details.getByText("瓦片接缝不连续")).toBeVisible();
  await details.getByRole("button", { name: "修复此变体" }).click();
  await expect(details.getByText("将更新的变体 1")).toBeVisible();
  await details.getByRole("button", { name: "确认并开始修复" }).click();
  await expect(page.getByRole("button", { name: "取消任务" })).toBeEnabled();
  await expectNoHorizontalOverflow(page);
});

test("英文生成需求保留在编辑页，项目页头显示本地化摘要", async ({ page, isMobile }) => {
  const englishBrief = "Create one editable OpenBone character rig with an east-facing wave.";
  const prompt = page.getByRole("textbox", { name: "描述你的游戏素材需求" });
  await prompt.fill(englishBrief);
  await page.getByRole("button", { name: "创建项目" }).click();
  const summary = page.locator(".pf-detail-hero");
  await expect(summary).toContainText("1 项资产 · 2 个变体");
  await expect(summary).not.toContainText(englishBrief);
  const alignment = await summary.evaluate(hero => {
    const bounds = hero.getBoundingClientRect();
    return {
      textTop: hero.querySelector(".pf-detail-hero-content")!.getBoundingClientRect().top - bounds.top,
      actionsBottom: bounds.bottom - hero.querySelector(".pf-detail-hero-actions")!.getBoundingClientRect().bottom,
    };
  });
  expect(alignment.textTop).toBeLessThanOrEqual(24);
  if (!isMobile) expect(alignment.actionsBottom).toBeLessThanOrEqual(24);

  await page.getByRole("button", { name: "English" }).click();
  await expect(summary).toContainText("1 asset · 2 variants");
  await page.getByRole("button", { name: "中文" }).click();
  await summary.getByRole("link", { name: "在首页修改需求" }).click();
  await expect(prompt).toHaveValue(englishBrief);
});

test("项目执行日志可筛选、查看追踪详情和切换运行诊断", async ({ page }) => {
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
  await page.getByRole("link", { name: "执行日志", exact: true }).click();
  await expect(page.getByRole("heading", { name: "项目执行日志" })).toBeVisible();
  await page.getByText("渲染素材", { exact: true }).click();
  await expect(page.getByRole("link", { name: traceId, exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await page.getByRole("link", { name: "下一页" }).click();
  await expect(page.getByText("Worker 领取任务", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "返回最新" }).click();
  await page.getByRole("combobox", { name: "级别" }).click();
  await page.getByRole("option", { name: "错误", exact: true }).click();
  await page.getByRole("button", { name: "应用筛选" }).click();
  await expect(page).toHaveURL(/level=error/);
  await expect(page.getByText("没有符合条件的日志。")).toBeVisible();
  await page.getByRole("link", { name: "清除筛选" }).click();
  await expect(page.getByText("渲染素材", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "返回项目" }).click();
  await expect(page.getByRole("heading", { name: recentProject.name, exact: true })).toBeVisible();
  await page.getByRole("link", { name: "执行日志", exact: true }).click();
  await page.getByRole("link", { name: "运行诊断", exact: true }).click();
  await expect(page.getByText("活跃 Worker", { exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

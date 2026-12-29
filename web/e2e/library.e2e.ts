import { expect, test } from "@playwright/test";
import { recentProject } from "./studio-fixture";

test("资产库循环播放仅由帧时序描述的动态素材", async ({ page }, testInfo) => {
  const asset = {
    id: "ast_sprout", projectId: recentProject.id, projectName: recentProject.name, name: "灵植生长",
    family: "item", kind: "misc", status: "approved", form: "clip", motion: "animated",
    coverFileId: "fil_sprout", coverAnimationFileId: "meta_sprout", createdAt: "2026-12-05T09:30:00.000Z",
  };
  const atlas = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAACgAAAASCAYAAAApH5ymAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAOklEQVRIiWNgGAWjYBCCjEsV//FhUs2722f/Hx8edSAhMBqCGaNpkEQwmov7RouZAS5mRsEoYKAfAACzBKwwUu+WOAAAAABJRU5ErkJggg==", "base64");
  await page.route("**/api/v1/**", route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/v1/projects") return route.fulfill({ json: { projects: [recentProject] } });
    if (pathname === "/api/v1/assets/search") return route.fulfill({ json: { assets: [asset], page: 1, limit: 20, total: 1 } });
    if (pathname.endsWith("/media/fil_sprout")) return route.fulfill({ contentType: "image/png", body: atlas });
    if (pathname.endsWith("/media/meta_sprout")) return route.fulfill({ json: { preview: { kind: "animation", playback: "once", frames: [
      { name: "seed", rect: [2, 1, 16, 16], durationMs: 100 },
      { name: "sprout", rect: [22, 1, 16, 16], durationMs: 150 },
    ] } } });
    return route.fallback();
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/library");
  const card = page.getByRole("link", { name: /灵植生长/ });
  const poster = card.locator(".pf-library-poster");
  const atlasImage = poster.locator("img");
  await card.scrollIntoViewIfNeeded();
  await expect(card.getByText("动态", { exact: true })).toBeVisible();
  await expect(poster).toHaveAttribute("data-cropped", "true");
  expect(await atlasImage.evaluate(img => img.getAnimations().length)).toBe(0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect.poll(() => atlasImage.evaluate(img => img.getAnimations()[0]?.effect?.getComputedTiming().currentIteration ?? -1))
    .toBeGreaterThanOrEqual(2);
  await page.screenshot({ path: testInfo.outputPath("library-atlas-loop.png"), fullPage: true });
});

test("资产库跨项目分页、筛选、预览动画、对比修订并下载", async ({ page, isMobile }, testInfo) => {
  const { id } = recentProject;
  const another = { ...recentProject, id: "prj_gallery", name: "雾港图鉴" };
  const assetId = "ast_test_scout";
  const details = { status: "approved", createdAt: "2026-12-05T09:30:00.000Z" };
  const scout = { ...details, id: assetId, projectId: id, projectName: recentProject.name,
    name: "发条侦察兵", family: "character", kind: "clip", form: "clip", motion: "animated", coverFileId: "fil_rev_new",
    coverFrame: { width: 32, height: 16, rect: [0, 0, 16, 16] }, coverAnimationFileId: "meta_rev_new" };
  const bottle = { ...details, id: "ast_glass", projectId: another.id, projectName: another.name,
    name: "琥珀瓶", family: "item", kind: "consumable", form: "still", motion: "static", coverFileId: "fil_glass" };
  const map = { ...details, id: "ast_map", projectId: another.id, projectName: another.name,
    name: "雾港地图", family: "map", kind: "tilemap", form: "layout", motion: "static", coverFileId: "fil_map" };
  const revisions = ["rev_new", "rev_old"].map((revisionId, index) => ({
    id: revisionId, number: 2 - index, status: "approved", styleRevisionId: null, origin: "generation",
    payload: { action: "wave" }, payloadDigest: "a".repeat(64), technicalReport: null,
    files: [
      { id: "fil_" + revisionId, role: "normalized", mime: "image/png", metadata: { width: 32, height: 16 } },
      { id: "meta_" + revisionId, role: "metadata", mime: "application/json", metadata: {} },
    ],
  }));
  await page.route("**/api/v1/**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/v1/projects") return route.fulfill({ json: { projects: [recentProject, another] } });
    if (url.pathname === "/api/v1/assets/search") {
      const filter = url.searchParams;
      const limit = 2;
      const page = Number(filter.get("page") ?? 1);
      const matching = [scout, bottle, map].filter(asset =>
        (!filter.get("q") || asset.name.includes(filter.get("q")!)) &&
        (["projectId", "family", "form", "status", "motion"] as const).every(key => !filter.get(key) || filter.get(key) === asset[key]));
      return route.fulfill({ json: { total: matching.length, page, limit, assets: matching.slice((page - 1) * limit, page * limit) } });
    }
    if (url.pathname.includes("/media/meta_")) {
      return route.fulfill({ json: { preview: { kind: "animation", playback: "loop", frames: [
        { name: "pose1", rect: [0, 0, 16, 16], durationMs: 150 },
        { name: "pose2", rect: [16, 0, 16, 16], durationMs: 150 },
      ] } } });
    }
    if (url.pathname.includes("/media/fil_")) {
      const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
      return route.fulfill({ contentType: "image/png", body: png });
    }
    if (url.pathname !== `/api/v1/projects/${id}/assets/${assetId}`) return route.fallback();
    return route.fulfill({ json: {
      asset: { id: assetId, name: "发条侦察兵", approvedRevisionId: revisions[0]!.id },
      revisions, tags: [], lineage: {},
    } });
  });
  await page.goto("/library");
  await expect(page.getByRole("heading", { name: "资产库" })).toBeVisible();
  const results = page.getByRole("region", { name: "检索资产" });
  await expect(results.getByRole("status")).toHaveText("3 项资产");
  const scoutCard = page.getByRole("link", { name: /发条侦察兵/ });
  const bottleCard = page.getByRole("link", { name: /琥珀瓶/ });
  await expect(scoutCard.getByText("动态", { exact: true })).toBeVisible();
  await expect(bottleCard.getByText("静态", { exact: true })).toBeVisible();
  const poster = scoutCard.locator(".pf-library-poster img");
  await poster.scrollIntoViewIfNeeded();
  await expect.poll(() => poster.evaluate(image => image.getAnimations()[0]?.effect?.getComputedTiming().currentIteration ?? -1))
    .toBeGreaterThanOrEqual(2);
  await expect(bottleCard.locator("img")).toHaveCount(1);
  expect(await bottleCard.locator("img").evaluate(image => image.getAnimations().length)).toBe(0);
  await page.getByRole("button", { name: "暂停预览" }).click();
  await expect.poll(() => poster.evaluate(image => image.getAnimations()[0]?.playState)).toBe("paused");
  await page.getByRole("button", { name: "继续预览" }).click();
  await poster.scrollIntoViewIfNeeded();
  await expect.poll(() => poster.evaluate(image => image.getAnimations()[0]?.playState)).toBe("running");
  await expect(bottleCard.getByText(another.name)).toBeVisible();
  await expect(bottleCard.locator("time")).toHaveAttribute("datetime", details.createdAt);
  await expect(page.locator("#asset-detail")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("library-catalog.png"), fullPage: true });
  await page.getByRole("link", { name: "下一页" }).click();
  await expect(page).toHaveURL(/page=2/);
  await expect(page.getByRole("link", { name: /雾港地图/ })).toBeVisible();
  await expect(scoutCard).toHaveCount(0);
  await page.getByRole("link", { name: "上一页" }).click();
  await expect(scoutCard).toBeVisible();
  const search = page.getByRole("searchbox", { name: "资产名称或 ID" });
  await page.getByRole("combobox", { name: "所属项目" }).selectOption(another.id);
  await page.getByRole("combobox", { name: "素材类型" }).selectOption("static");
  await page.getByRole("button", { name: "检索资产" }).click();
  await expect(results.getByRole("status")).toHaveText("2 项资产");
  await expect(scoutCard).toHaveCount(0);
  await page.getByRole("link", { name: "清除筛选" }).click();
  await expect(scoutCard).toBeVisible();
  await search.fill("侦察");
  await page.getByRole("combobox", { name: "素材类型" }).selectOption("animated");
  await page.getByRole("combobox", { name: "类别" }).selectOption("character");
  await page.getByText("更多筛选",{exact:true}).click();
  await page.getByRole("combobox", { name: "产物形态" }).selectOption("clip");
  await page.getByRole("combobox", { name: "状态" }).selectOption("approved");
  if (isMobile) await page.getByRole("button", { name: "检索资产" }).tap();
  else await search.press("Enter");
  await expect(results.getByRole("status")).toHaveText(/1 项资产/);
  await page.getByRole("link", { name: "列表视图" }).click();
  await expect(page.locator(".pf-library-grid")).toHaveAttribute("data-view", "list");
  await page.getByRole("link", { name: /发条侦察兵/ }).click();
  await expect(page.getByRole("heading", { name: "发条侦察兵" })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("project")).toBe(id);
  if (isMobile) await expect(results).toBeHidden();
  else await expect(results).toBeVisible();
  const scrubber = page.getByRole("slider", { name: "帧", exact: true });
  await expect(scrubber).toHaveAttribute("aria-valuetext", "1 / 2");
  await page.getByRole("button", { name: "帧 2", exact: true }).click();
  await expect(scrubber).toHaveAttribute("aria-valuetext", "2 / 2");
  await page.getByRole("combobox", { name: "对照修订" }).selectOption("rev_old");
  await expect(page).toHaveURL(/compare=rev_old/);
  await page.reload();
  await expect(page.getByRole("heading", { name: /修订 #1/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /修订 #2/ })).toBeVisible();
  await page.getByRole("combobox", { name: "查看修订" }).selectOption("rev_old");
  await expect(page).toHaveURL(/revision=rev_old/);
  await expect(page.getByRole("combobox", { name: "对照修订" })).toHaveValue("");
  await expect(scrubber).toHaveAttribute("aria-valuetext", "1 / 2");
  const gifFormat = page.getByRole("radio", { name: "GIF", exact: true });
  await gifFormat.scrollIntoViewIfNeeded();
  if (isMobile) await gifFormat.tap();
  else await gifFormat.check();
  await expect(gifFormat).toBeChecked();
  await page.screenshot({ path: test.info().outputPath("ux-06-reuse.png"), scale: "css" });
  const fileRequest = page.waitForResponse(response => response.url().includes("/media/fil_rev_old/download?"));
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "下载 GIF 动画", exact: true }).click();
  const fileResponse = await fileRequest;
  expect(fileResponse.ok()).toBe(true);
  expect(new URL(fileResponse.url()).searchParams.get("format")).toBe("gif");
  expect((await download).suggestedFilename()).toBe("pixelforge-rev_old.gif");
  await page.getByRole("link", { name: "返回资产库" }).click();
  await expect(results).toBeVisible();
  await expect(search).toHaveValue("侦察");
  await expect(page.getByRole("combobox", { name: "类别" })).toHaveValue("character");
  await expect(page.getByRole("combobox", { name: "所属项目" })).toHaveValue("");
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);

  await page.goto("/library?project=" + another.id);
  const projectFilter = page.getByRole("combobox", { name: "所属项目" });
  await expect(projectFilter).toBeEnabled();
  await expect(projectFilter).toHaveValue(another.id);
  await expect(results.getByRole("status")).toHaveText("2 项资产");

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/library");
  await expect(poster).toBeVisible();
  await poster.scrollIntoViewIfNeeded();
  await expect(page.getByRole("button", { name: "暂停预览" })).toHaveCount(0);
  expect(await poster.evaluate(image => image.getAnimations().length)).toBe(0);
});

test("技能只占一张卡，完整序列与指定阶段分别下载对应修订", async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const projectId = recentProject.id;
  const skill = { id: "ast_skill", name: "赤曜熔环", projectId, projectName: recentProject.name, family: "vfx",
    kind: "burst", form: "clip", motion: "animated", status: "approved", createdAt: recentProject.lastActivityAt,
    coverFileId: "fil_sequence", coverFrame: { width: 128, height: 16, rect: [0, 0, 16, 16] } };
  const stages = ["charge", "release", "impact", "dissipate"].map(stage => ({
    stage, assetId: "ast_" + stage, revisionId: "rev_" + stage, frameCount: 2,
  }));
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
  await page.route("**/api/v1/**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/v1/projects") return route.fulfill({ json: { projects: [recentProject] } });
    if (url.pathname === "/api/v1/assets/search") {
      expect(url.searchParams.get("groupSkills")).toBe("1");
      return route.fulfill({ json: { total: 1, page: 1, limit: 20, assets: [skill] } });
    }
    const asset = /\/assets\/ast_(skill|charge|release|impact|dissipate)$/.exec(url.pathname);
    if (asset) {
      const part = asset[1] === "skill" ? "sequence" : asset[1];
      const revision = "rev_" + part;
      return route.fulfill({ json: {
        asset: { id: "ast_" + asset[1], name: "赤曜熔环 · " + part, approvedRevisionId: revision },
        revisions: [{ id: revision, number: 1, status: "approved", styleRevisionId: null, origin: "generation",
          payload: {}, payloadDigest: "a".repeat(64), technicalReport: null, files: [
            { id: "fil_" + part, role: "normalized", mime: "image/png", metadata: { width: part === "sequence" ? 128 : 32, height: 16 } },
            { id: "meta_" + part, role: "metadata", mime: "application/json", metadata: {} },
          ] }],
        tags: [], lineage: {},
        effectSequences: part === "sequence" ? { rev_sequence: { name: skill.name, stages } } : undefined,
      } });
    }
    if (url.pathname.includes("/media/meta_")) {
      const complete = url.pathname.endsWith("meta_sequence");
      return route.fulfill({ json: { preview: { kind: "animation", playback: "once",
        frames: Array.from({ length: complete ? 8 : 2 }, (_, i) => ({
          name: "frame-" + i, rect: [16 * i, 0, 16, 16], durationMs: 100,
        })),
        stages: (complete ? stages : stages.filter(item => url.pathname.endsWith("meta_" + item.stage)))
          .map((item, index) => ({ stage: item.stage, firstFrame: index * 2, frameCount: 2, durationMs: 200 })),
      } } });
    }
    if (url.pathname.includes("/media/fil_")) return route.fulfill({ contentType: "image/png", body: png });
    return route.fallback();
  });

  await page.goto("/library");
  await expect(page.getByRole("link", { name: /赤曜熔环/ })).toHaveCount(1);
  await page.getByRole("link", { name: /赤曜熔环/ }).click();
  const selector = page.getByRole("navigation", { name: "动画范围" });
  const scrubber = page.getByRole("slider", { name: "帧", exact: true });
  await expect(selector.getByRole("link", { name: "完整序列" })).toHaveAttribute("aria-current", "true");
  await expect(scrubber).toHaveAttribute("aria-valuetext", "1 / 8");
  await expect(page.getByRole("combobox", { name: "阶段", exact: true })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("skill-sequence.png"), fullPage: true });
  async function download(part: string) {
    await expect(page.getByRole("radio", { name: "GIF", exact: true })).toBeChecked();
    const request = page.waitForResponse(response => response.url().includes("/media/fil_" + part + "/download?"));
    const file = page.waitForEvent("download");
    await page.getByRole("button", { name: "下载 GIF 动画", exact: true }).click();
    expect(new URL((await request).url()).searchParams.get("format")).toBe("gif");
    expect((await file).suggestedFilename()).toBe("pixelforge-rev_" + part + ".gif");
  }
  await download("sequence");
  await selector.getByRole("link", { name: /释放/ }).click();
  await expect(page).toHaveURL(/stage=release/);
  await expect(scrubber).toHaveAttribute("aria-valuetext", "1 / 2");
  await download("release");
  await page.reload();
  await expect(selector.getByRole("link", { name: /释放/ })).toHaveAttribute("aria-current", "true");
  await expect(scrubber).toHaveAttribute("aria-valuetext", "1 / 2");
  await page.screenshot({ path: testInfo.outputPath("skill-stage.png"), fullPage: true });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await selector.getByRole("link", { name: "完整序列" }).click();
  await expect(scrubber).toHaveAttribute("aria-valuetext", "1 / 8");
});

test("接入页可以重新检查 API、切换客户端并复制项目配置", async ({ page }) => {
  await page.addInitScript(() => {
    let value = "";
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async (text: string) => { value = text; },
      readText: async () => value,
    } });
  });
  let health = 0;
  await page.route("**/api/v1/projects", route => route.fulfill({ json: { projects: [recentProject] } }));
  await page.route("**/api/v1/health", route => route.fulfill({ status: health ? 200 : 503,
    json: { ok: health === 2, worker: { online: health === 2 } } }));
  await page.goto("/integrations");
  await expect(page.getByRole("status")).toHaveText("本地 API 无法访问");
  health = 1;
  await page.getByRole("button", { name: "重新检查" }).click();
  await expect(page.getByRole("status")).toContainText("本地 API 可访问，Worker 离线");
  health = 2;
  await page.getByRole("button", { name: "重新检查" }).click();
  await expect(page.getByRole("status")).toHaveText("本地 API 可访问");
  const copy = page.getByRole("button", { name: "复制配置" });
  await expect(copy).toBeDisabled();
  await page.getByRole("combobox", { name: "授权项目" }).selectOption(recentProject.id);
  const directory = page.getByRole("textbox", { name: "PixelForge 仓库绝对路径" });
  await directory.fill("PixelForge");
  await expect(directory).toHaveAttribute("aria-invalid", "true");
  await expect(copy).toBeDisabled();
  await directory.fill("C:/Dev/PixelForge");
  await expect(page.getByRole("heading", { name: "Codex" })).toBeVisible();
  await expect(page.getByText(/mcp_servers.pixelforge.env/)).toContainText(recentProject.id);
  await copy.click();
  await expect(page.getByText("配置已复制")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("[mcp_servers.pixelforge]");
  await page.getByRole("button", { name: "Claude Code JSON" }).click();
  await expect(page.getByRole("heading", { name: "Claude Code" })).toBeVisible();
  await copy.click();
  await expect(page.getByText("配置已复制")).toBeVisible();
  expect(JSON.parse(await page.evaluate(() => navigator.clipboard.readText())).mcpServers.pixelforge).toEqual({
    command: "bun", args: ["run", "C:/Dev/PixelForge/src/client/mcp.ts"], env: { PIXELFORGE_MCP_PROJECT_ID: recentProject.id },
  });
  await expect(page.getByRole("link", { name: "查看项目任务" })).toHaveAttribute("href", new RegExp(recentProject.id));
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await page.locator(".pf-language-select").selectOption("en");
  await expect(page.getByRole("heading", { name: "MCP integration" })).toBeVisible();
});

test("上游修订按需加载，失败重试后可对比当前版并回退", async ({ page, isMobile }, info) => {
  const project = recentProject.id;
  const root = "/api/v1/projects/" + project;
  let calls = 0;
  const detail = (id: string, name: string) => ({
    asset: { id, name, approvedRevisionId: id + "_2" }, lineage: {}, tags: [],
    revisions: [2,1].map(number => ({ id: id + "_" + number, number, status: "approved", origin: "generation",
      payload: {}, files: [], technicalReport: null, styleRevisionId: null })),
  });
  await page.route("**/api/v1/**", route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/v1/projects") return route.fulfill({json:{projects:[recentProject]}});
    if (pathname === "/api/v1/assets/search") return route.fulfill({json:{page:1,limit:20,total:0,assets:[]}});
    if (pathname === root+"/assets/ast_root") return route.fulfill({json:detail("ast_root","村庄地图")});
    if (pathname === root+"/assets/ast_tree") return route.fulfill({json:detail("ast_tree","松树")});
    if (pathname === root+"/revisions/ast_root_2/dependencies") {
      calls++;
      if (calls === 1) return route.fulfill({status:503,json:{code:"unavailable"}});
      return route.fulfill({json:{dependencies:[
        {assetId:"ast_tree",assetName:"松树",revisionId:"ast_tree_1",number:1,direct:true,active:false,activeRevisionId:"ast_tree_2",activeNumber:2},
        {assetId:"ast_tile",assetName:"苔藓地块",revisionId:"ast_tile_3",number:3,direct:false,active:true,activeRevisionId:"ast_tile_3",activeNumber:3},
      ]}});
    }
    if (pathname.endsWith("/dependencies")) return route.fulfill({json:{dependencies:[]}});
    return route.fallback();
  });
  const url = "/library?project="+project+"&asset=ast_root&revision=ast_root_2&compare=ast_root_1";
  await page.goto(url);
  const section = page.locator(".pf-library-upstream");
  const toggle = section.locator("summary");
  await expect(toggle).toBeVisible();
  await page.screenshot({path:info.outputPath("revision-top.png"),scale:"css"});
  expect(calls).toBe(0);
  if (isMobile) await toggle.tap();
  else { await toggle.focus(); await page.keyboard.press("Enter"); }
  await section.getByRole("button",{name:"重试"}).click();
  await expect(section.getByText("间接引用")).toBeVisible();
  await expect(section.getByText("当前批准版")).toBeVisible();
  await section.screenshot({path:info.outputPath("upstream.png"),scale:"css"});
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await section.getByRole("link",{name:/对比当前版/}).click();
  await expect(page).toHaveURL(/revision=ast_tree_1&compare=ast_tree_2/);
  await expect(page.getByRole("heading",{name:"松树",exact:true})).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(new RegExp("compare=ast_root_1"));
  await page.getByRole("combobox",{name:"查看修订"}).selectOption("ast_root_1");
  await expect(page).toHaveURL(/revision=ast_root_1/);
  await toggle.click();
  await expect(section.getByText("暂无关联修订")).toBeVisible();
  await expect(section.getByText("松树")).toHaveCount(0);
});

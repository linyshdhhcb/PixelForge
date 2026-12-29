import { encode } from "fast-png";
import { expect, test } from "@playwright/test";
import { defaultStyle } from "../../src/domain/style-presets";
import type { EditPlan, Revision, Variant } from "../features/project-workspace/types";
import { fixtureSummary, mockStudioApi, plan, recentProject } from "./studio-fixture";

test("六个项目页面拥有独立地址、选中状态、旧链接映射与响应式正文", async ({ page }, info) => {
  await mockStudioApi(page);
  const root = "/studio/projects/" + recentProject.id;
  await page.route("**/generation/workspace-summary?*", route => route.fulfill({
    json: fixtureSummary(recentProject, {
      projectInventory: { autoRun: false, expected: 2, planned: 2, generated: 2, accepted: 0, blocked: 0, rework: 0 },
      libraryAssetCount: 3,
    }),
  }));
  await page.route("**/style/sty_browser", route => route.fulfill({ json: { style: {
    id: "sty_browser", number: 1, payload: defaultStyle(), payloadDigest: "a".repeat(64), createdAt: recentProject.lastActivityAt,
  } } }));
  const tabs = [
    ["概览", "overview", recentProject.name],
    ["范围", "scope", "产出范围"],
    ["风格", "style", "风格与依赖"],
    ["生产", "production", "生产流水线"],
    ["验收", "review", "预览与验收"],
    ["交付", "delivery", "项目交付"],
  ];
  await page.goto("/studio?project=" + recentProject.id);
  const navigation = page.getByRole("navigation", { name: "项目导航" });
  for (const [label, route, heading] of tabs) {
    const tab = navigation.getByRole("link", { name: label, exact: true });
    if (route === "production") {
      await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
      await expect(tab).toBeInViewport();
    }
    await tab.click();
    await expect(page).toHaveURL(new RegExp(root + "/" + route + "$"));
    await expect(tab).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
    if (route === "production") await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(2);
    if (route === "overview") {
      await expect(page.getByText("生成完成", { exact: true })).toBeVisible();
      await expect(page.getByText("资产库素材 3", { exact: true })).toBeVisible();
      await expect(page.getByText(/发布清单已生成 2 \/ 2 · 美术通过 0/)).toBeVisible();
    }
    const location = page.getByRole("navigation", { name: "当前位置" });
    await expect(location.getByText(recentProject.name)).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    if (route === "style") await expect(page.getByText("示例美术参考 · 溪谷光照与材质")).toBeVisible();
    await page.screenshot({ path: info.outputPath(route + ".png"), fullPage: true });
  }
  await page.reload();
  await expect(navigation.getByRole("link", { name: "交付" })).toHaveAttribute("aria-current", "page");
  const workspaceSearch = page.getByRole("searchbox", { name: "搜索项目或游戏…" });
  await workspaceSearch.focus();
  await expect(workspaceSearch).toBeFocused();
  await expect.poll(() => workspaceSearch.evaluate(element => element.getBoundingClientRect().width)).toBeGreaterThan(150);
  await workspaceSearch.blur();
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(root + "/review$"));
  for (const [hash, destination] of [["plan", "scope"], ["run-history", "production"], ["quality", "review#quality"], ["results", "review"], ["download", "delivery"]]) {
    await page.goto("/studio?project=" + recentProject.id + "#" + hash, { waitUntil: "commit" });
    await expect(page).toHaveURL(new RegExp(root + "/" + destination + "$"));
  }
  await page.locator(".pf-language-select").selectOption("en");
  await expect(page.getByRole("navigation", { name: "Project navigation" }).getByRole("link", { name: "Delivery" })).toHaveAttribute("aria-current", "page");
});

test("验收台预览帧、提交修改计划并采用对比中的修订", async ({ page, isMobile }) => {
  await mockStudioApi(page);
  const root = "/studio/projects/" + recentProject.id;
  const api = "/api/v1/projects/" + recentProject.id;
  const hash = "a".repeat(64);
  const original: Revision = {
    id: "rev_original", assetId: "ast_review", number: 1, predecessorId: null, status: "approved", technicalReport: null,
    files: [{ id: "fil_original", fileKey: "prop", mime: "image/png", metadata: {}, sha256: hash }],
  };
  const candidate: Revision = {
    ...original, id: "rev_candidate", number: 2, predecessorId: original.id, status: "candidate",
    files: [{ ...original.files[0], id: "fil_candidate" }],
    technicalReport: { workspaceEdit: { machinePassed: true, changedPixels: 12, strategy: "recolor" } },
  };
  const variant: Variant = {
    id: "fire:release", planId: "apn_review", status: "passed", error: null, originalRevisionId: original.id, automatic: false,
    hasCandidate: false, runId: null, slot: { ...plan.slots[0],
      spec: { ...plan.slots[0].spec, name: "火焰螺旋", profile: "effect", form: "clip", production: "skill-effect" } },
    artifact: { assetId: original.assetId, revisionId: original.id, fileId: original.files[0].id, sha256: hash, bytes: 120, width: 32, height: 16,
      title: "火焰螺旋", preview: { kind: "animation", playback: "once", frames: [
        { name: "first", rect: [0, 0, 16, 16], durationMs: 40 }, { name: "second", rect: [16, 0, 16, 16], durationMs: 60 },
      ] } },
  };
  let edit: EditPlan | null = null;
  let summaryReads = 0;
  let editPlanReads = 0;
  await page.route("**" + api + "/generation/workspace-summary?*", route => {
    summaryReads++;
    return route.fulfill({
      json: fixtureSummary(recentProject, { variants: [variant], totals: { planned: 1, generated: 1, passed: 1, pending: 0, failed: 0 } }),
    });
  });
  const asset = api + "/assets/" + original.assetId;
  await page.route("**" + asset + "/revisions", route => route.fulfill({ json: { revisions: [original, ...(edit?.candidate ? [edit.candidate] : [])] } }));
  await page.route("**" + asset + "/revision-plans", route => {
    if (route.request().method() === "GET") {
      editPlanReads++;
      const plans = edit ? [edit] : [];
      if (edit?.state === "queued") edit = { ...edit, state: "succeeded", candidate };
      return route.fulfill({ json: { plans } });
    }
    expect(route.request().postDataJSON()).toMatchObject({ instruction: "把火焰改成蓝色", frames: [1, 2], sourceRevisionId: original.id });
    edit = { id: "edit_preview", digest: hash, sourceRevisionId: original.id, state: "draft", jobId: null, candidate: null, error: null,
      snapshot: { instruction: "把火焰改成蓝色", protect: "", frameCount: 2, modelRuns: 1, dependencyIds: [], allowedColors: null } };
    return route.fulfill({ json: edit });
  });
  await page.route("**" + asset + "/revision-plans/edit_preview/confirm", route => {
    edit = { ...edit!, state: "queued", jobId: "job_revision" };
    return route.fulfill({ json: edit });
  });
  await page.route("**" + asset + "/reviews", route => {
    expect(route.request().postDataJSON()).toMatchObject({ decision: "approve", revisionId: candidate.id, expectedActiveRevisionId: original.id });
    const adopted = { ...candidate, status: "approved" as const };
    edit = { ...edit!, candidate: adopted };
    return route.fulfill({ json: { revision: adopted, affectedDependents: [] } });
  });
  // The second pose is two pixels above the first. Keep the source grid 1:1.
  const pixels = new Uint8Array(32 * 16 * 4);
  for (const frameIndex of [0, 1]) {
    for (let y = 4; y < 15; y++) {
      for (let x = 5; x < 11; x++) {
        if (y > 11 && (x === 7 || x === 8)) continue;
        const offset = ((y - frameIndex * 2) * 32 + frameIndex * 16 + x) * 4;
        pixels.set(y > 12 ? [250, 182, 72, 255] : [92, 210, 247, 255], offset);
      }
    }
  }
  const strip = Buffer.from(encode({ width: 32, height: 16, channels: 4, data: pixels }));
  await page.route("**" + api + "/media/fil_*", route => route.fulfill({ contentType: "image/png", body: strip }));
  await page.goto(root + "/review");
  const frame = page.getByRole("button", { name: "帧 2", exact: true });
  await frame.click();
  await expect(frame).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: test.info().outputPath("ux-03-frame.png"), scale: "css" });
  await expect(page.getByRole("slider", { name: "帧", exact: true })).toHaveAttribute("aria-valuetext", "2 / 2");
  await expect.poll(() => editPlanReads).toBe(1);
  expect(summaryReads).toBe(1);
  await page.getByRole("textbox", { name: "修改要求" }).fill("把火焰改成蓝色");
  await page.getByRole("button", { name: "交给 Agent 修改" }).click();
  await page.getByRole("button", { name: "确认生成候选" }).click();
  const comparison = page.getByRole("heading", { name: "修订对比" });
  await expect(comparison).toBeVisible({ timeout: 15_000 });
  if (isMobile) await page.getByRole("button", { name: "查看候选" }).click();
  await expect(page.getByRole("img", { name: "Agent 候选" })).toBeVisible();
  await page.getByRole("button", { name: "采用候选" }).click();
  const delivery = page.getByRole("link", { name: "交付采用的修订" });
  await expect(delivery).toHaveAttribute("href", /revisionId=rev_candidate/);
});

test("分阶段动画默认打开完整序列，缩略图分组和阶段深链接保留各自的帧数", async ({ page, isMobile }) => {
  await mockStudioApi(page);
  const root = "/studio/projects/" + recentProject.id;
  const effects = [
    ["charge", "蓄力", 5], ["release", "释放", 6], ["impact", "命中", 6],
    ["dissipate", "消散", 8], ["sequence", "完整序列", 25],
  ] as const;
  const variants: Variant[] = effects.map(([effectStage, label, count]) => ({
    id: "thunder:" + effectStage, planId: "apn_thunder", status: "passed", error: null, runId: null,
    originalRevisionId: "rev_" + effectStage, automatic: false, hasCandidate: false,
    slot: { ...plan.slots[0], spec: { ...plan.slots[0].spec, key: "thunder", name: "苍雷裂地",
      profile: "effect", production: "skill-effect", form: "clip", variant: { key: effectStage, label, effectStage } } },
    artifact: { assetId: "ast_" + effectStage, revisionId: "rev_" + effectStage, fileId: "fil_" + effectStage,
      title: "苍雷裂地 · " + label, sha256: "a".repeat(64), bytes: 120, width: 16 * count, height: 16,
      preview: { kind: "animation", playback: "once", frames: Array.from({ length: count }, (_, index) =>
        ({ name: `${effectStage}-${index + 1}`, rect: [index * 16, 0, 16, 16], durationMs: 40 })) },
    },
  }));
  const totals = { planned: 5, generated: 5, passed: 5, pending: 0, failed: 0 };
  const report = fixtureSummary(recentProject, {
    totals, variants, groups: [{ id: "effect", ...totals, fileIds: variants.slice(0, 4).map(item => item.artifact!.fileId) }],
  });
  await page.route("**/generation/workspace-summary?*", route => route.fulfill({ json: report }));
  await page.route("**/generation/workspace-activity**", route => route.fulfill({
    contentType: "text/event-stream", body: "data: " + JSON.stringify(report) + "\n\n",
  }));
  await page.route("**/media/fil_*", route => route.fulfill({
    contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"),
  }));

  await page.goto(root + "/review");
  const frame = page.getByRole("slider", { name: "帧", exact: true });
  await expect(page.locator(".pw-review-selected")).toContainText("完整序列");
  await expect(frame).toHaveAttribute("aria-valuetext", "1 / 25");
  const outputs = page.locator(".pw-review-queue");
  const previousOutput = outputs.getByRole("button", { name: "上一个产物" });
  const nextOutput = outputs.getByRole("button", { name: "下一个产物" });
  await expect(nextOutput).toBeDisabled();
  const listPosition = await outputs.boundingBox();
  const previewPosition = await page.locator(".pw-preview-stage").boundingBox();
  expect(listPosition).not.toBeNull();
  expect(previewPosition).not.toBeNull();
  if (isMobile) {
    expect(listPosition!.y + listPosition!.height).toBeLessThanOrEqual(previewPosition!.y);
    await previousOutput.tap();
  } else {
    expect(listPosition!.x + listPosition!.width).toBeLessThanOrEqual(previewPosition!.x);
    await previousOutput.press("Enter");
  }
  await expect(frame).toHaveAttribute("aria-valuetext", "1 / 8");
  await expect(outputs.getByRole("button", { name: /苍雷裂地.*消散/ })).toHaveAttribute("aria-pressed", "true");
  if (!isMobile) await expect(previousOutput).toBeFocused();
  await nextOutput.click();
  await expect(frame).toHaveAttribute("aria-valuetext", "1 / 25");
  const canvas = page.locator(".pw-review-media .pf-detail-preview-surface");
  const previous = canvas.getByRole("button", { name: "上一帧" });
  const next = canvas.getByRole("button", { name: "下一帧" });
  await expect(previous).toBeDisabled();
  await expect(next).toHaveText("");
  await expect(page.getByRole("button", { name: "下一帧" })).toHaveCount(1);
  if (isMobile) await next.tap();
  else await next.press("Enter");
  await expect(frame).toHaveAttribute("aria-valuetext", "2 / 25");
  await previous.click();
  await expect(frame).toHaveAttribute("aria-valuetext", "1 / 25");
  await page.getByRole("button", { name: "帧 25", exact: true }).click();
  await expect(frame).toHaveAttribute("aria-valuetext", "25 / 25");
  await expect(next).toBeDisabled();
  await expect.poll(() => page.locator(".pf-detail-frames").evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
  await page.getByRole("button", { name: "帧 25", exact: true }).press("Home");
  await expect(frame).toHaveAttribute("aria-valuetext", "1 / 25");
  await canvas.getByRole("button", { name: "浅色背景" }).click();
  await expect(canvas.locator(".pf-detail-preview-viewport")).toHaveCSS("background-color", "rgb(244, 246, 252)");
  await canvas.getByRole("button", { name: "深色背景" }).click();
  await expect(canvas.locator(".pf-detail-preview-viewport")).toHaveCSS("background-color", "rgb(9, 13, 22)");
  await page.getByRole("combobox", { name: "预览速度" }).selectOption("2");
  const toggle = page.getByRole("button", { name: "循环预览" });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  await page.getByRole("button", { name: "播放动画" }).click();
  await expect.poll(() => page.locator(".pf-detail-frames").evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
  await expect.poll(() => page.locator(".pf-detail-frames").evaluate(el => el.scrollLeft), { intervals: [40] }).toBe(0);
  await page.getByRole("button", { name: "暂停动画" }).click();
  await expect(page.locator(".animation-timing")).toContainText("单次");

  await page.goto(root + "/agent?workbench=classic");
  await expect(page.locator("#aw-preview-title")).toContainText("完整序列");
  const format = page.locator(".aw-preview-actions select");
  await expect(format).toHaveValue("gif");
  await format.selectOption("png");
  await expect(page.locator(".aw-preview-actions button").first()).toContainText("图集");

  await page.goto(root + "/delivery");
  const samples = page.locator(".pw-package-variant");
  await expect(samples).toHaveCount(5);
  for (const [, label, count] of effects) await expect(samples.filter({ hasText: label })).toContainText(count + " 帧");
  await expect(page.locator(".pw-package-sample .pw-thumb")).toHaveCount(15);
  const individual = page.locator(".pw-single-download");
  await expect(individual).toContainText("完整序列");
  await expect(individual.getByText("总帧数").locator("..")).toHaveText(/总帧数\s*25/);

  await samples.filter({ hasText: "蓄力" }).click();
  await expect(individual.getByText("总帧数").locator("..")).toHaveText(/总帧数\s*5/);
  await individual.getByRole("link", { name: "打开播放预览" }).click();
  await expect(page).toHaveURL(/revisionId=rev_charge/);
  await expect(frame).toHaveAttribute("aria-valuetext", "1 / 5");
});

test("验收翻页同步预览并为不同产物暂存修订输入", async ({ page }) => {
  await mockStudioApi(page);
  const variants: Variant[] = Array.from({ length: 13 }, (_, i) => ({
    id: "slot" + i, planId: "apn_multi", status: "passed", error: null, runId: null,
    originalRevisionId: "rev_multi" + i, automatic: false, hasCandidate: false,
    slot: { ...plan.slots[0]!, id: "slot" + i, spec: { ...plan.slots[0]!.spec, key: "prop" + i, name: "宝石 " + (i + 1) } },
    artifact: { assetId: "ast_multi" + i, revisionId: "rev_multi" + i, fileId: "fil_multi" + i,
      title: "宝石 " + (i + 1), sha256: "a".repeat(64), bytes: 1024, width: 32, height: 32 },
  }));
  await page.route("**/generation/workspace-summary?*", route => route.fulfill({
    json: fixtureSummary(recentProject, { variants, totals: { planned: 13, generated: 13, passed: 13, failed: 0, pending: 0 } }),
  }));
  await page.goto("/studio/projects/" + recentProject.id + "/review");
  const draft = page.locator("textarea[name=instruction]");
  await draft.fill("保留高光，边缘改为淡蓝");
  await page.getByText("保留要求与修改范围").click();
  await page.locator("input[name=target-color]").fill("#aaddff");
  await page.getByRole("button", { name: "下一页", exact: true }).click();
  await expect(page.locator(".pw-review-selected")).toContainText("宝石 13");
  await expect(page.locator(".pw-review-list button[aria-pressed=true]")).toContainText("宝石 13");
  await expect(draft).toHaveValue("");
  await page.getByRole("button", { name: "上一页", exact: true }).click();
  await expect(draft).toHaveValue("保留高光，边缘改为淡蓝");
  await expect(page.locator("input[name=target-color]")).toHaveValue("#aaddff");
});

test("自动拆批项目默认汇总全部产物，仍可查看单独批次", async ({ page }) => {
  await mockStudioApi(page);
  const root = "/studio/projects/" + recentProject.id;
  const names = ["早期批次·青玉", "中间批次·铜牌", "最后批次·竹篮"];
  const variants: Variant[] = names.map((name, i) => {
    const id = `release-${i + 1}`;
    const slot = { ...plan.slots[0]!, id, spec: { ...plan.slots[0]!.spec, key: id, name } };
    const artifact = { assetId: `ast_${id}`, revisionId: `rev_${id}`, fileId: `fil_${id}`, title: name,
      sha256: "a".repeat(64), bytes: 96, width: 32, height: 32 };
    return { id, planId: `apn_${id}`, batchId: `bat_${id}`, slot, status: "passed", artifact,
      originalRevisionId: artifact.revisionId, hasCandidate: false, automatic: false, runId: null, error: null };
  });
  const batches = variants.map(item => ({ id: item.batchId!, createdAt: recentProject.lastActivityAt, state: "succeeded", count: 1,
    planIds: [item.planId] })).reverse();
  await page.route(/\/generation\/workspace-(summary|activity)(\?|$)/, route => {
    const selected = new URL(route.request().url()).searchParams.get("batchId");
    const batch = batches.find(item => item.id === selected);
    const visible = batch ? variants.filter(item => item.batchId === batch.id) : variants;
    const totals = { planned: visible.length, generated: visible.length, passed: visible.length, pending: 0, failed: 0 };
    const result = fixtureSummary(recentProject, { wholeProject: !batch, batches, variants: visible, next: "delivery",
      plan: { planId: variants[2]!.planId, plan: { ...plan, slots: [variants[2]!.slot] }, locale: "zh-CN" },
      projectBrief: "三批独立素材的原始需求",
      batch: batch ? { ...batch, traceId: "a".repeat(32), error: null, reservedModelRuns: 1, reservedBytes: 1024, chunkCount: 1 } : null,
      projectInventory: { autoRun: true, expected: 3, planned: 3, generated: 3, accepted: 0, blocked: 0, rework: 0 },
      libraryAssetCount: 3, totals, groups: [{ id: "prop", ...totals, fileIds: [] }] });
    if (new URL(route.request().url()).pathname.endsWith("workspace-activity")) {
      return route.fulfill({ contentType: "text/event-stream", body: "data: " + JSON.stringify(result) + "\n\n" });
    }
    return route.fulfill({ json: result });
  });
  await page.goto(root + "/overview");
  const breakdown = page.getByRole("link").filter({ hasText: /3 个变体/ });
  await expect(breakdown).toContainText(names[0]!);
  await breakdown.click();
  await expect(page).toHaveURL(/\/review\?profile=prop$/);
  const review = page.locator(".pw-review-list");
  for (const name of names) await expect(review.getByText(name, { exact: true })).toBeVisible();
  await expect(page.locator(".pw-page-heading")).toContainText("美术验收通过 0 / 3 项素材");
  const search = page.getByRole("searchbox", { name: "搜索产物" });
  await search.fill("竹篮");
  await expect(page.locator(".pw-review-selected")).toContainText("竹篮");
  await search.fill("没有这个名字");
  await expect(page.locator(".pw-review-detail")).toHaveCount(0);
  await page.getByRole("button", { name: "重置筛选" }).click();
  await expect(search).toHaveValue("");
  const tabs = page.getByRole("navigation", { name: "项目导航" });
  await tabs.getByRole("link", { name: "交付", exact: true }).click();
  await expect(page.locator(".pw-export-selection strong")).toHaveText("3");
  await tabs.getByRole("link", { name: "生产", exact: true }).click();
  await expect(page.getByRole("progressbar", { name: "整项目已生成素材" })).toHaveAttribute("value", "3");
  const batchPicker = page.getByRole("combobox", { name: "生产批次" });
  await batchPicker.selectOption(batches[0]!.id);
  await expect(page).toHaveURL(/batchId=bat_release-3$/);
  await expect(page.getByRole("progressbar", { name: "当前批次已生成变体" })).toHaveAttribute("value", "1");
  await batchPicker.selectOption("");
  await expect(page.getByRole("progressbar", { name: "整项目已生成素材" })).toHaveAttribute("value", "3");
  await page.getByRole("link", { name: "Agent 工作台" }).click();
  if(test.info().project.name.includes("mobile"))await page.getByText("详情",{exact:true}).click();
  await page.getByText("需求与规划", { exact: true }).click();
  await expect(page.locator(".ws-history")).toContainText("已规划 3 个变体");
  await expect(page.locator(".ws-history .bubble")).toContainText("三批独立素材的原始需求");
  await expect(page.getByRole("link", { name: "查看资产范围" })).toHaveAttribute("href", root + "/scope");
  if(test.info().project.name.includes("mobile")){await page.keyboard.press("Escape");await page.locator(".ws-project").click()}
  await page.locator(".pf-studio-lab .item").filter({ hasText: names[1] }).click();
  await page.getByRole("button", { name: "工作流工具" }).click();
  const reviewTool = page.getByRole("dialog").getByRole("link", { name: "验收" });
  await expect(reviewTool).toHaveAttribute("href", /review\?slotId=release-2$/);
  await reviewTool.click();
  await expect(page.locator(".pw-review-selected")).toContainText(names[1]!);
  await tabs.getByRole("link", { name: "生产", exact: true }).click();
  await expect(page.getByRole("link", { name: "Agent 工作台" })).toHaveAttribute("href", /slotId=release-2/);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
});

test("整项目受阻时区分未入队的规划和可恢复的生产批次", async ({ page }) => {
  await mockStudioApi(page);
  const root = "/studio/projects/" + recentProject.id;
  const counts = { expected: 30, planned: 30, generated: 25, accepted: 0, blocked: 5, rework: 0 };
  const latest = { id: "bat_blocked", createdAt: recentProject.lastActivityAt, state: "blocked", count: 12, planIds: ["apn_saved"] };
  let requeued = false;
  let runtimeStopped = false;
  const release = () => ({ autoRun: true, counts, detail: null, groups: [{ ...counts, number: 2, batchId: latest.id,
    batchState: "confirmed", state: requeued ? "queued" : "blocked", canRetryPlanning: !requeued, error: null,
    planId: "apn_saved", exportId: null }] });
  await page.route("**/generation/workspace-summary?*", route => route.fulfill({ json: fixtureSummary(recentProject, {
    wholeProject: true, libraryAssetCount: 29, projectInventory: { ...counts, autoRun: true }, running: requeued && !runtimeStopped,
    batches: [latest], recoveryBatches: runtimeStopped ? [latest.id] : [], next: "production",
  }) }));
  await page.route("**/release", route => route.fulfill({ json: release() }));
  await page.route("**/release/groups/2/retry-planning", route => {
    expect(route.request().method()).toBe("POST");
    requeued = true;
    return route.fulfill({ status: 202, json: release() });
  });
  const releaseLoaded = () => page.waitForResponse(response => response.url().endsWith("/release") && response.ok());
  await Promise.all([releaseLoaded(), page.goto(root + "/production")]);
  const retry = page.getByRole("button", { name: "重试规划", exact: true });
  await expect(retry).toBeVisible();
  await expect(page.getByRole("button", { name: "恢复生产", exact: true })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("ux-04-recover.png"), scale: "css" });
  await retry.click();
  await expect(page.getByText("未完成规划已重新排队。")).toBeVisible();
  await expect(retry).toHaveCount(0);

  runtimeStopped = true;
  await Promise.all([releaseLoaded(), page.reload()]);
  await expect(page.getByRole("link", { name: "前往批次恢复生产" })).toHaveAttribute("href", /production\?batchId=bat_blocked$/);
  await expect(retry).toHaveCount(0);
});

test("并行生产同时显示两个阶段和依赖，刷新后仍可筛选", async ({page}, info) => {
  await mockStudioApi(page);
  const totals = { planned:3,generated:0,passed:0,pending:0,failed:0 };
  const variants: Variant[] = ["running","running","waiting"].map((status,index) => ({
    id:"variant"+index, planId:"plan_parallel", slot:{ ...plan.slots[0]!, id:"variant"+index,
      spec:{ ...plan.slots[0]!.spec, name:["青玉","木牌","溪岸"][index]! } },
    originalRevisionId:null,automatic:false,runId:"job_parallel",hasCandidate:false,artifact:null,error:null,
    status,stage:index===0?"prepare":"process",waitingFor:index===2?"variant0":null,
  }));
  const batch = {id:"bat_parallel",state:"running",createdAt:recentProject.lastActivityAt,traceId:"0".repeat(32),
    error:null,reservedModelRuns:3,reservedBytes:8192,chunkCount:3,
    execution:{durationMs:0,activeSince:new Date(Date.now()-2000).toISOString()},retryableJobIds:["job_safe","job_risky"],
    retryBudgets:[{jobId:"job_safe",unfinished:1,spent:1,limit:1,additional:1}],chargeRisk:[{job_id:"job_risky",part_key:"remote"}]};
  let completed = false;
  await page.route("**/generation/workspace-summary?*", route => route.fulfill({json:fixtureSummary(recentProject,{
    totals,variants,
    projectInventory: { autoRun:true, expected:30, planned:27, generated:15, accepted:12, blocked:0, rework:0 },
    batch:completed ? {...batch,state:"succeeded",execution:{durationMs:324220,activeSince:null}} : batch,
    running:!completed,groups:[{id:variants[0]!.slot.spec.profile,...totals,fileIds:[]}],
    jobs:[{id:"job_safe",ordinal:1,state:"failed",stage:"submit",error:{code:"provider_balance"}},
      {id:"job_parallel",ordinal:0,state:completed?"succeeded":"running",stage:"process",error:null,
        execution:{durationMs:129500,activeSince:null}}],next:"production",
  })}));
  await page.goto("/studio/projects/"+recentProject.id+"/production?batchId=bat_parallel");
  await expect(page.getByText("正在生产 2 项 · 等待上游 1 项")).toBeVisible();
  await expect(page.getByText("发布清单已生成 15 / 30", {exact:false})).toBeVisible();
  await expect(page.getByRole("alert").filter({hasText:"模型服务的用量额度已用完"})).toBeVisible();
  await expect(page.getByRole("progressbar", {name:"当前批次已生成变体"})).toHaveAttribute("max", "3");
  await expect(page.locator(".pw-stages [data-state=current]")).toHaveCount(2);
  const runtime = page.locator(".pw-execution-overview");
  await expect(runtime).toContainText("批次历时");
  const first = await runtime.locator("time").getAttribute("datetime");
  await expect(runtime.locator("time")).not.toHaveAttribute("datetime", first!);
  await info.attach("并行生产首屏", {body:await page.screenshot(),contentType:"image/png"});
  const retryRequest = page.waitForRequest(request => request.url().includes("/generation/batches/bat_parallel/retry") && request.method() === "POST");
  await page.route("**/generation/batches/bat_parallel/retry", route => route.fulfill({json:{}}));
  page.once("dialog", async dialog => {
    expect(dialog.message()).toContain("追加 1 次模型调用");
    await dialog.accept();
  });
  await page.getByRole("button",{name:/仅恢复安全子任务/}).click();
  expect((await retryRequest).postDataJSON()).toEqual({acknowledgePossibleCharge:false,additionalModelRuns:1,jobIds:["job_safe"]});
  await page.reload();
  await page.getByRole("combobox",{name:"状态",exact:true}).selectOption("waiting");
  const group = page.locator(".pw-queue-group");
  if (await group.getAttribute("open") === null) await group.locator("summary").click();
  await expect(group.getByText(/^上游 · 青玉/)).toBeVisible();
  await expect(group.locator(".pw-row")).toHaveCount(1);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await info.attach("依赖筛选", {body:await page.screenshot(),contentType:"image/png"});
  completed = true;
  await page.reload();
  await expect(runtime).toHaveText("批次历时5 分 24 秒");
  await page.goto("/studio/projects/"+recentProject.id+"/production?batchId=bat_parallel&runId=job_parallel");
  await expect(runtime).toHaveText("执行耗时2 分 9 秒");
});

test("发布清单提交一次就后台排队并显示自动生产进度", async ({ page }, info) => {
  await mockStudioApi(page);
  const base = "/api/v1/projects/" + recentProject.id + "/release";
  const root = "/studio/projects/" + recentProject.id;
  const empty = { expected: 0, planned: 0, generated: 0, accepted: 0, blocked: 0, rework: 0 };
  let counts = empty;
  let group = { ...counts, number: 1, planId: null as string | null, batchId: null as string | null, batchState: null as string | null,
    exportId: null, state: "queued", error: null, canRetryPlanning: false };
  const requests: string[] = [];
  const view = () => ({
    autoRun: counts.expected > 0, counts, groups: counts.expected ? [group] : [], detail: counts.expected ? { number: 1,
      items: [{ key: "release-1", name: "惊雷落点", required: group.planned ? 1 : 0, generated: 0, accepted: 0, blocked: false, rework: false }] } : null,
  });
  await page.route("**" + base, route => route.fulfill({ json: view() }));
  await page.on("request", request => {
    if (request.method() === "POST" && request.url().includes(base)) requests.push(new URL(request.url()).pathname);
  });
  await page.route("**" + base + "?group=1", route => {
    const current = view();
    if (counts.expected) {
      counts = { ...counts, planned: 1 };
      group = { ...group, ...counts, planId: "apn_release", batchId: "bat_release", batchState: "confirmed", state: "producing" };
    }
    return route.fulfill({ json: current });
  });
  await page.route("**" + base + "/inventory", route => {
    const input = route.request().postDataJSON();
    expect(input).toMatchObject({ expectedCount: 1, brief: "惊雷落点｜俯视闪电", locale: "zh-CN", productionMode: "agent" });
    counts = { ...empty, expected: 1 };
    group = { ...group, ...counts };
    return route.fulfill({ status: 201, json: view() });
  });
  const ready = Promise.withResolvers<void>();
  await page.route("**/generation/workspace-summary?*", async route => {
    await ready.promise;
    await route.fallback();
  }, { times: 1 });
  await page.goto(root + "/scope");
  const inventory = page.getByText("发布清单", { exact: true });
  const engine = page.getByRole("combobox", { name: "像素引擎" });
  try {
    await expect(engine).toBeDisabled();
    await inventory.click();
    await page.getByLabel("目标数量").fill("1");
  } finally {
    ready.resolve();
  }
  await expect(engine).toBeEnabled();
  await expect(page.getByLabel("目标数量")).toHaveValue("1");
  await page.getByLabel("目标素材清单").fill("惊雷落点｜俯视闪电");
  await page.getByRole("button", { name: "提交并自动生产" }).click();
  await expect(page.getByText("惊雷落点", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "生成发行 ZIP" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "规划本组" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "确认资产计划" })).toHaveCount(0);
  await expect(page.getByText("正在生成与质检", { exact: true })).toBeVisible({ timeout: 12_000 });
  await expect(page.getByRole("link", { name: "查看生产" })).toHaveAttribute("href", /production\?batchId=bat_release$/);
  expect(requests).toEqual([base + "/inventory"]);
  await expect(page.getByText("产出 0/1 · 美术 0/1")).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  await info.attach("发布清单", { body: await page.screenshot(), contentType: "image/png" });
});

test("审核动画修订时可填写五项美术评分并保存", async ({ page }, info) => {
  await mockStudioApi(page);
  const root = "/studio/projects/" + recentProject.id;
  const base = "/api/v1/projects/" + recentProject.id;
  const item: Variant = {
    id: "stage:impact", planId: "apn_release", originalRevisionId: "rev_art", automatic: false, hasCandidate: false,
    status: "passed", runId: null, error: null, slot: { ...plan.slots[0]!,
      spec: { ...plan.slots[0]!.spec, name: "惊雷落点", form: "clip", profile: "effect" } },
    artifact: { assetId: "ast_art", revisionId: "rev_art", fileId: "fil_art", sha256: "a".repeat(64), bytes: 200, width: 32, height: 16,
      title: "惊雷落点", preview: { kind: "animation", playback: "once", frames: [
        { name: "first", rect: [0, 0, 16, 16], durationMs: 60 }, { name: "second", rect: [16, 0, 16, 16], durationMs: 90 },
      ] } },
  };
  let review: unknown = null;
  await page.route("**" + base + "/generation/workspace-summary?*", route => route.fulfill({
    json: fixtureSummary(recentProject, { variants: [item], totals: { planned: 1, generated: 1, pending: 0, passed: 1, failed: 0 } }),
  }));
  await page.route("**" + base + "/release/reviews/rev_art", route => {
    if (route.request().method() === "POST") {
      review = route.request().postDataJSON();
      expect(review).toMatchObject({ decision: "approved", scores: { silhouette: 4, readability: 4, style: 4, motion: 4, impact: 4 } });
    }
    return route.fulfill({ json: { review } });
  });
  await page.goto(root + "/review");
  await page.getByText("发行美术验收", { exact: true }).click();
  for (const label of ["轮廓与辨识度", "游戏尺寸可读性", "风格一致性", "动作节奏", "命中或动作反馈"]) {
    await page.getByLabel(label).selectOption("4");
  }
  await page.getByRole("button", { name: "通过美术验收" }).click();
  await expect(page.getByText("当前修订已通过发行美术验收。")).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  await info.attach("发行美术验收", { body: await page.screenshot(), contentType: "image/png" });
});

import {resolve} from "node:path";
test("角色测试场只播放已有方向并在关闭时释放画布",async({page,isMobile},info)=>{
  await mockStudioApi(page);
  const clip={action:"walk",direction:"S",duration:500,frames:Array.from({length:4},(_,i)=>({
    x:i*32,y:0,w:32,h:32,ax:16,ay:30,end:125*(i+1)}))};
  await page.route("**/generation/motion-sets",r=>r.fulfill({json:{clips:[{identity:"仙田 · 剑修",fileId:"fil_down",clip}],characters:[
    {identity:"仙田 · 剑修",name:"剑修",root:"rev_base",height:47,hand:"right",
      features:[{role:"gear",description:"银剑",side:"right"}],sources:[{action:"walk",direction:"S",revision:"rev_s",fileId:"fil_down"}]}
  ]}}));
  await page.route("**/media/fil_down",r=>r.fulfill({path:resolve("../demos/yimu-xiantian/assets/down.png"),contentType:"image/png"}));
  await page.goto("/studio/projects/"+recentProject.id+"/review");
  const lab=page.locator("details").filter({hasText:"角色测试场"});
  const title=lab.locator(":scope > summary");
  await title.click();
  await expect(lab.locator(".pw-character-card")).toContainText("银剑");
  await lab.locator(".pw-character-card summary").click();
  await expect(lab.getByRole("link",{name:"walk · S PNG"})).toHaveAttribute("href",/fil_down.*format=png/);
  const canvas=lab.locator("canvas");
  await canvas.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(lab.locator("output")).toContainText("不镜像");
  const south=lab.getByRole("button",{name:"S",exact:true});
  if(isMobile)await south.tap();else await south.click();
  await expect.poll(()=>canvas.evaluate((c:HTMLCanvasElement)=>c.getContext("2d")!.getImageData(0,0,240,100).data.some(n=>n>0))).toBe(true);
  await expect(lab.getByRole("link",{name:"分层 ZIP"})).toHaveAttribute("href",/rev_s\/layers$/);
  await expect(canvas).toHaveAttribute("data-frame",/^[1-3]$/);
  await lab.getByRole("button",{name:"暂停",exact:true}).click();
  const pausedFrame=await canvas.getAttribute("data-frame");
  expect(pausedFrame).not.toBeNull();
  await lab.getByRole("slider").press("ArrowRight");
  await expect(lab.getByRole("slider")).toHaveValue("1");
  await expect(canvas).toHaveAttribute("data-frame",pausedFrame!);
  await lab.getByRole("button",{name:"播放",exact:true}).click();
  await expect(canvas).not.toHaveAttribute("data-frame",pausedFrame!);
  await lab.screenshot({path:info.outputPath("motion.png"),scale:"css"});
  await title.click();
  await expect(canvas).toHaveCount(0);
});

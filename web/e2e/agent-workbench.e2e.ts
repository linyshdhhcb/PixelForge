import { expect, test } from "@playwright/test";
import { encode } from "fast-png";
import { createdProjectId, fixtureSummary, mockStudioApi, plan, recentProject } from "./studio-fixture";

test("Agent 工作台切换期间继续接收真实形状的任务事件并下载同一素材", async ({ page, isMobile }, testInfo) => {
  await mockStudioApi(page);
  const project = { ...recentProject, id: createdProjectId };
  const base = "/api/v1/projects/" + project.id;
  const path = "/studio/projects/" + project.id;
  const runId = "job_browserchest";
  const planId = "plan_browserchest";
  const publishedFile = "file_closed";
  const stat = { planned: 2, generated: 1, passed: 1, pending: 0, failed: 0 };
  const artifact = { assetId: "ast_closed", revisionId: "rev_closed", fileId: publishedFile, sha256: "a".repeat(64),
    bytes: 341, width: 16, height: 16, title: "铜边宝箱 · 关闭状态" };
  let published = false;
  let correction = 0;
  const corrections = ["slot.correcting", "slot.corrected"].map((kind, index) => ({
    jobId: runId, seq: index + 2, kind, slotId: "chest:closed", createdAt: "2026-01-01T12:00:01Z",
    details: { round: 1, reason: "loop", raw: "DO_NOT_DISPLAY_MODEL_PAYLOAD" },
  }));
  let writes = 0;
  let subscriptions = 0;
  const update = () => fixtureSummary(project, {
    latest: { planId, plan, model: null, prompt: plan.intent.summary },
    plan: { planId, plan, locale: "zh-CN" },
    jobs: [{ id: runId, ordinal: 0, state: "running", stage: "submit", error: null }],
    variants: plan.slots.map((slot, index) => ({ id: "prop/" + slot.id, planId, slot, runId, automatic: false,
      status: published && index === 0 ? "passed" : "running",
      artifact: published && index === 0 ? artifact : null,
      originalRevisionId: published && index === 0 ? artifact.revisionId : null, hasCandidate: false, error: null,
    })),
    events: [...(published ? [{ jobId: runId, seq: 4, kind: "slot.published",
      slotId: "chest:closed", createdAt: "2026-01-01T12:00:03Z" }] : []),
      ...corrections.slice(0, correction).reverse(),
      { seq: 1, kind: "slot.started",
      slotId: "chest:closed", createdAt: "2026-01-01T12:00:00Z" }],
    totals: published ? stat : { ...stat, generated: 0, passed: 0 },
    running: true, next: "production",
  });

  await page.route("**" + base + "/generation/workspace-summary**", route => route.fulfill({ json: update() }));
  await page.route("**" + base + "/media/" + publishedFile + "/download?**", route => route.fulfill({
    contentType: "image/png", body: Buffer.from(encode({ width: 16, height: 16, channels: 3, data: new Uint8Array(768) })),
  }));
  await page.route("**" + base + "/generation/workspace-activity**", async route => {
    subscriptions++;
    await route.fulfill({ contentType: "text/event-stream", body: "retry: 250\ndata: " + JSON.stringify(update()) + "\n\n" });
  });
  page.on("request", request => { if (request.method() === "POST" && request.url().includes(base)) writes++; });
  await page.goto(path + "/production?runId=" + runId);
  const tabs = page.getByRole("navigation", { name: "项目导航" });
  await expect(tabs.getByRole("link")).toHaveCount(6);
  const switcher = page.getByRole("navigation", { name: "项目视图" });
  await switcher.getByRole("link", { name: "Agent 工作台" }).click();
  await expect(page).toHaveURL(/\/agent\?runId=job_browserchest/);
  await expect(page.getByRole("heading", { name: "Agent 工作台" })).toBeVisible();
  await expect(page.getByText("开始生成", { exact: true })).toBeVisible();
  const stage = page.locator(".cr-stage").getByRole("status");
  correction = 1;
  await expect(stage).toHaveText("Agent 正在自动修正 · 第 1 次 · 循环接缝跳变");
  await expect(page.getByText("DO_NOT_DISPLAY_MODEL_PAYLOAD")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: testInfo.outputPath("auto-correction.png"), fullPage: true });
  correction = 2;
  await expect(stage).toHaveText("修正已通过校验 · 第 1 次 · 循环接缝跳变");
  await expect(page.getByText(/读取失败，正在尝试恢复连接/)).toHaveCount(0);
  await page.getByRole("textbox", { name: "工作台提示词" }).fill("后续增加铜矿素材");
  await expect(page.getByRole("button", { name: "发送" })).toBeDisabled();
  const tools = switcher.getByRole("button", { name: "工作流工具" });
  const panel = page.getByRole("dialog", { name: "工作流工具" });
  if (isMobile) await tools.tap();
  else await tools.press("Enter");
  await expect(panel.getByRole("link")).toHaveCount(6);
  await expect(panel.getByRole("link", { name: "生产" })).toHaveAttribute("data-next", "true");
  await expect(panel.getByRole("link", { name: "验收" })).toHaveAttribute("href", /review\?runId=job_browserchest$/);
  await expect.poll(() => panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: testInfo.outputPath("workflow-tools.png"), scale: "css" });
  if (isMobile) await panel.getByRole("button", { name: "关闭工作流工具" }).tap();
  else await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  if (!isMobile) await expect(tools).toBeFocused();
  await expect(page.getByRole("textbox", { name: "工作台提示词" })).toHaveValue("后续增加铜矿素材");
  await tools.click();
  await panel.getByRole("link", { name: "生产" }).click();
  await expect(page).toHaveURL(/\/production\?runId=job_browserchest/);
  await expect(page.locator(".pw-timeline")).toContainText("修正已通过校验 · 第 1 次 · 循环接缝跳变");
  await expect(page.locator(".pw-timeline")).not.toContainText("slot.correct");
  await expect(tabs.getByRole("link")).toHaveCount(6);
  await switcher.getByRole("link", { name: "Agent 工作台" }).click();
  await expect(page.getByRole("textbox", { name: "工作台提示词" })).toHaveValue("后续增加铜矿素材");
  published = true;
  await expect(page.getByText("质检通过，产物已登记")).toBeVisible();
  await page.getByText(/较早的生产事件/).click();
  await expect(page.locator(".aw-history li").filter({ hasText: "循环接缝跳变" })).toHaveCount(2);
  if (isMobile) await page.getByRole("link", { name: "产物", exact: true }).click();
  await page.getByRole("button", { name: "已完成", exact: true }).click();
  await expect(page.getByRole("button", { name: /关闭状态/ })).toHaveCount(1);
  await expect(page.getByRole("button", { name: /打开状态/ })).toHaveCount(0);
  await page.getByRole("button", { name: /关闭状态/ }).click();

  const preview = page.getByRole("region", { name: "铜边宝箱 · 关闭状态" });
  const img = preview.getByRole("img", { name: "铜边宝箱 · 关闭状态" });
  await expect(img).toHaveAttribute("src", base + "/media/" + publishedFile);
  await expect.poll(() => img.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  const response = page.waitForResponse(item => item.url().includes(base + "/media/" + publishedFile + "/download?format=png"));
  const [file] = await Promise.all([page.waitForEvent("download"), preview.getByRole("button", { name: "下载图片" }).click()]);
  expect((await response).status()).toBe(200);
  expect(file.suggestedFilename()).toBe("ast_closed.png");
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  expect(writes).toBe(0);
  expect(subscriptions).toBeGreaterThan(1);
  await page.screenshot({ path: testInfo.outputPath("agent-workbench.png"), fullPage: true });

  await page.route("**" + base + "/assets/ast_closed/revision-plans", route => route.fulfill({
    status: 202, json: { id: "edit_closed", state: "queued", sourceRevisionId: "rev_closed" },
  }));
  await preview.getByRole("button", { name: "仅修改配色" }).click();
  await page.getByRole("textbox", { name: "工作台提示词" }).fill("把宝箱的铜边改成银色");
  const createDraft = page.waitForRequest(request => request.method() === "POST" && request.url().endsWith("/assets/ast_closed/revision-plans"));
  await page.getByRole("button", { name: "发送", exact: true }).click();
  expect((await createDraft).postDataJSON()).toEqual({ sourceRevisionId: "rev_closed", instruction: "把宝箱的铜边改成银色", autoGenerate: true });
  await expect(page.getByRole("link", { name: "查看修订结果" })).toHaveAttribute("href", /\/review\?.*editId=edit_closed/);
  expect(writes).toBe(1);
});

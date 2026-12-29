import { expect, test } from "@playwright/test";
import { createdProjectId, fixtureSummary, mockStudioApi, plan, recentProject } from "./studio-fixture";

test("工作台先显示模型片段，收到后续片段后原位补全并可重连", async ({ page }) => {
  await mockStudioApi(page);
  const project = { ...recentProject, id: createdProjectId };
  const path = "/studio/projects/" + project.id;
  const base = "**/api/v1/projects/" + project.id + "/generation";
  const runId = "job_reply";
  const planId = "apn_reply";
  const planState = { planId, plan, locale: "zh-CN" };
  let complete = false;
  await page.route(base + "/workspace-summary**", route => route.fulfill({ json: fixtureSummary(project, {
    plan: planState, jobs: [{ id: runId, ordinal: 0, state: "running", stage: "submit", error: null }], running: true,
  }) }));
  await page.route(base + "/workspace-activity**", route => route.fulfill({
    contentType: "text/event-stream", body: "data: " + JSON.stringify(fixtureSummary(project, { plan: planState, running: true })) + "\n\n",
  }));
  await page.route(base + "/workspace-reply-stream**", route => route.fulfill({
    contentType: "text/event-stream",
    body: "retry: 250\ndata: " + JSON.stringify({ running: !complete, replies: [{
      id: "rep_1", backend: "pi", status: complete ? "complete" : "streaming", createdAt: "2026-01-01T12:00:00Z",
      planId, jobId: runId, slotId: null, text: complete ? "我正在绘制灯笼，并检查轮廓。" : "我正在绘制灯笼",
    }] }) + "\n\n",
  }));
  // Distinguish cold navigation/hydration from the time to render an actual reply.
  const firstReply = page.waitForResponse(response =>
    new URL(response.url()).pathname.endsWith("/generation/workspace-reply-stream") && response.ok(),
  );
  await Promise.all([page.goto(path + "/agent?runId=" + runId), firstReply]);
  if(test.info().project.name.includes("mobile"))await page.getByText("详情",{exact:true}).click();
  await expect(page.getByText("我正在绘制灯笼", { exact: true })).toBeVisible();
  await expect(page.getByText("正在回复…")).toBeVisible();
  complete = true;
  await expect(page.getByText("我正在绘制灯笼，并检查轮廓。", { exact: true })).toHaveCount(1);
  await expect(page.getByText("正在回复…")).toHaveCount(0);
  await page.keyboard.press("Escape");
  const switcher = page.getByRole("navigation", { name: "项目视图" });
  await switcher.getByRole("button", { name: "工作流工具" }).click();
  await page.getByRole("dialog").getByRole("link", { name: "生产" }).click();
  await expect(page).toHaveURL(/\/production\?runId=job_reply$/);
  await expect(page.getByRole("navigation", { name: "项目导航" }).getByRole("link")).toHaveCount(6);
  await switcher.getByRole("link", { name: "Agent 工作台" }).click();
  await expect(page.getByText("我正在绘制灯笼，并检查轮廓。", { exact: true })).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});

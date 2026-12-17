import { expect, test, type Page } from "@playwright/test";
import type { Job, RunSummary } from "../features/project-workspace/production/run-types";
import { fixtureSummary, recentProject } from "./studio-fixture";

const projectUrl = `/api/v1/projects/${recentProject.id}`;

async function mockRunHistory(page: Page, firstState: Job["state"] = "needs_attention") {
  const states: Job["state"][] = [firstState, "succeeded", "failed", ...Array<Job["state"]>(7).fill("cancelled")];
  const runs: RunSummary[] = states.map((state, index) => {
    const id = `job_history${index}`;
    return {
      id, state, planId: null, statusUrl: `${projectUrl}/jobs/${id}`,
      createdAt: new Date(Date.UTC(2026, 11, 4, 11 - index, 5)).toISOString(),
    };
  });
  await page.route("**" + projectUrl + "/generation/workspace-summary?*", route => {
    const id = new URL(route.request().url()).searchParams.get("runId");
    const current = runs.find(run => run.id === id) ?? runs[0];
    return route.fulfill({ json: fixtureSummary(recentProject, {
      runs, jobs: [{ id: current.id, ordinal: 0, state: current.state, stage: "process", error: null }],
      running: current.state === "running", next: "production",
    }) });
  });
  await page.route(`**${projectUrl}/jobs/*`, route => {
    const path = new URL(route.request().url()).pathname;
    const run = runs.find(entry => entry.statusUrl === path);
    if (!run) return route.abort();
    const job: Job = {
      id: run.id, state: run.state, stage: "process", result: null, cancelRequested: false,
      actions: { canCancel: run.state === "running", canRetry: run.state === "failed" },
    };
    return route.fulfill({ json: { job, slots: [] } });
  });
  const ready = page.waitForResponse(response =>
    new URL(response.url()).pathname === projectUrl + "/generation/workspace-summary" && response.ok(), { timeout: 20_000 });
  await page.goto("/studio/projects/" + recentProject.id + "/production");
  await ready;
}

test("执行记录下拉支持键盘、触控和长列表", async ({ page, isMobile }, testInfo) => {
  await mockRunHistory(page);
  const picker = page.getByRole("combobox", { name: "选择执行记录" });
  const menu = page.getByRole("listbox");
  const latest = menu.getByRole("option", { name: /上次模型调用结果不明/ });
  const completed = menu.getByRole("option", { name: /素材已生成/ });
  await expect(picker).toContainText("上次模型调用结果不明");
  await expect(picker).toHaveAttribute("aria-expanded", "false");
  if (isMobile) await picker.tap();
  else await picker.press("Enter");
  await expect(menu).toBeVisible();
  await expect(latest).toHaveAttribute("data-state", "checked");
  await expect(menu.getByRole("option")).toHaveCount(10);
  await expect.poll(() => menu.evaluate(element => {
    const box = element.getBoundingClientRect();
    return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight;
  })).toBe(true);
  await testInfo.attach("执行记录展开态", { body: await page.screenshot(), contentType: "image/png" });

  if (isMobile) {
    await completed.tap();
  } else {
    await expect(latest).toBeFocused();
    const last = menu.getByRole("option").last();
    await page.keyboard.press("End");
    await expect(last).toBeFocused();
    await expect(last).toBeInViewport();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(picker).toBeFocused();
    await expect(picker).toContainText("上次模型调用结果不明");
    await picker.press("Space");
    await expect(latest).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(completed).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(picker).toBeFocused();
  }
  await expect(menu).toBeHidden();
  await expect(picker).toContainText("素材已生成");
  await expect(page).toHaveURL(/runId=job_history1/);
  await expect(page.locator(".pw-page-heading").getByText("已完成", { exact: true })).toBeVisible();
  await expect(page.locator("#run-history").getByRole("progressbar")).toBeVisible();
});

test("生成进行中禁用执行记录下拉", async ({ page }) => {
  await mockRunHistory(page, "running");
  const picker = page.getByRole("combobox", { name: "选择执行记录" });
  await expect(picker).toBeDisabled();
  await expect(picker).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("listbox")).toHaveCount(0);
});

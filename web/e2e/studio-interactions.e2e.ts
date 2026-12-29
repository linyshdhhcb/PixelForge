import { expect, test } from "@playwright/test";
import { createdProjectId, fixtureSummary, mockStudioApi, plan, recentProject } from "./studio-fixture";

const project = "/studio/projects/" + createdProjectId + "/agent";

test.beforeEach(async ({ page }) => {
  await mockStudioApi(page);
});

test("空项目类型、输入法和提交未确认后的恢复保持一致", async ({ page, isMobile }) => {
  const requests: { key: string; form: string }[] = [];
  await page.route("**/release/intake", route => {
    requests.push({
      key: route.request().headers()["idempotency-key"]!,
      form: route.request().postDataJSON().requestedForm,
    });
    if (requests.length === 1) return route.abort();
    return route.fulfill({ status: 202, json: { creationId: "job_recovered" } });
  });
  await page.route("**/jobs/job_recovered", route => route.fulfill({
    json: { job: { state: "running", request: { type: "workspace-creation/1" } } },
  }));
  await page.goto(project);
  const studio = page.locator(".pf-studio-lab");
  const field = studio.getByRole("textbox", { name: "创作需求" });
  const type = studio.getByLabel("素材类型");
  const active = studio.locator('.ws-empty [aria-pressed="true"]');
  await expect(active).toHaveText("2D 精灵");
  await expect(type).toHaveValue("1");
  await field.fill("宝箱草稿");
  const animation = studio.getByRole("button", { name: "动画", exact: true });
  if (isMobile) await animation.tap();
  else await animation.click();
  await expect(field).toBeFocused();
  await expect(type).toHaveValue("2");
  await expect(field).toHaveValue("");
  await expect(studio.locator("footer .tile")).toContainText("火苗");
  await type.selectOption("1");
  await expect(active).toHaveText("2D 精灵");
  await expect(field).toHaveValue("宝箱草稿");
  await type.selectOption("2");
  await expect(active).toHaveText("动画");
  await field.fill("火苗");
  await field.press("End");
  await field.press("Shift+Enter");
  await page.keyboard.insertText("循环");
  const prompt = "火苗\n循环";
  await expect(field).toHaveValue(prompt);
  const results = await field.evaluate(element => {
    const send = (options: KeyboardEventInit, code?: number) => {
      const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...options });
      if (code) Object.defineProperty(event, "keyCode", { value: code });
      return element.dispatchEvent(event);
    };
    return [send({ isComposing: true }), send({}, 229), send({ ctrlKey: true }), send({ repeat: true })];
  });
  expect(results).toEqual([true, true, true, false]);
  expect(requests).toHaveLength(0);
  await field.press("Enter");
  await expect(studio.getByRole("status")).toContainText("提交未确认");
  await expect(studio.getByRole("button", { name: "关闭提示" })).toBeInViewport({ ratio: 1 });
  expect(requests).toHaveLength(1);
  expect(requests[0]?.form).toBe("clip");

  await page.reload();
  await expect(field).toHaveValue(prompt);
  await expect(type).toHaveValue("2");
  await expect(active).toHaveText("动画");
  await expect(studio.getByRole("status")).toContainText("提交未确认");
  await page.goto("/studio/projects/" + recentProject.id + "/agent");
  await expect(field).toHaveValue("");
  await expect(type).toHaveValue("1");
  await page.goto(project);
  await expect(field).toHaveValue(prompt);
  expect(requests).toHaveLength(1);
  await page.locator(".pf-language-select").selectOption("en");
  await expect(studio.getByRole("status")).toContainText("Submission unconfirmed");
  await expect(studio.getByRole("button", { name: "Dismiss notice" })).toBeInViewport({ ratio: 1 });
  await studio.getByRole("textbox", { name: "Prompt" }).press("Enter");
  await expect(page).toHaveURL(/creationId=job_recovered/);
  expect(requests[0]?.key).toBeTruthy();
  expect(requests).toEqual([requests[0], requests[0]]);
  await page.locator(".pf-language-select").selectOption("zh-CN");
  await page.goto(project);
  await type.selectOption("2");
  await expect(field).toHaveValue("");
  await expect(studio.locator(".ws-notice")).toHaveCount(0);
});

test("清空未确认的输入后不再恢复，禁用存储时仍可编辑", async ({ page }) => {
  let orders = 0;
  await page.route("**/release/intake", route => { orders++; return route.abort(); });
  await page.goto(project);
  const field = page.getByRole("textbox", { name: "创作需求" });
  const notice = page.locator(".ws-notice");
  await field.fill("铜矿灯");
  await field.press("Enter");
  await expect(notice).toContainText("提交未确认");
  await field.clear();
  await page.reload();
  await expect(field).toHaveValue("");
  await expect(notice).toHaveCount(0);
  await page.evaluate(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("pf:studio:interrupted:")) throw new DOMException("No quota", "QuotaExceededError");
      set.call(this, key, value);
    };
  });
  await field.fill("灰色灯台");
  await field.press("Enter");
  await expect(notice).toContainText("刷新前请复制需求");
  await expect(field).toHaveValue("灰色灯台");
  await expect(field).toBeEditable();
  expect(orders).toBe(2);
});

test("画布的 Tab、专注、退出与滚轮操作保持可达", async ({ page, isMobile }) => {
  const summary = fixtureSummary({ ...recentProject, id: createdProjectId }, {
    variants: [{
      id: "item_0", planId: "plan_test", slot: plan.slots[0]!, status: "passed", runId: "job_test",
      automatic: false, originalRevisionId: "rev_closed", hasCandidate: false, error: null,
      artifact: {
        assetId: "ast_closed", revisionId: "rev_closed", fileId: "file_closed", sha256: "a".repeat(64),
        bytes: 200, width: 16, height: 16, title: "铜边宝箱",
      },
    }],
    totals: { planned: 1, generated: 1, passed: 1, failed: 0, pending: 0 },
  });
  await page.route("**/generation/workspace-summary**", route => route.fulfill({ json: summary }));
  await page.route("**/generation/workspace-activity**", route => route.fulfill({
    contentType: "text/event-stream", body: "retry: 5000\ndata: " + JSON.stringify(summary) + "\n\n",
  }));
  await page.goto(project);
  const studio = page.locator(".pf-studio-lab");
  await expect(studio.locator(".ws-hero")).toBeVisible();
  if (isMobile) {
    const drawer = studio.getByRole("button", { name: "详情", exact: true });
    await drawer.tap();
    await expect(drawer).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Escape");
    await expect(drawer).toBeFocused();
    await expect(drawer).toHaveAttribute("aria-expanded", "false");
  }
  const stage = studio.locator(".ws-stage");
  await stage.dispatchEvent("wheel", { deltaX: 30, deltaY: 0 });
  await stage.dispatchEvent("wheel", { deltaY: -30 });
  await expect(studio.locator("nav small")).toHaveText("125%");
  await studio.getByRole("button", { name: "重置画布" }).click();
  await expect(studio.locator("nav small")).toHaveText("100%");
  const trigger = studio.getByRole("button", { name: "无限画布" });
  await trigger.press("Enter");
  const canvas = page.getByRole("dialog", { name: "无限画布" });
  const surface = canvas.getByRole("group", { name: "画布区域" });
  await surface.focus();
  await page.keyboard.press("Tab");
  await expect(canvas.getByRole("button", { name: "素材", exact: true })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(surface).toBeFocused();
  await surface.dispatchEvent("wheel", { deltaX: 20, deltaY: 0, clientX: 160, clientY: 260 });
  await surface.dispatchEvent("wheel", { deltaY: -20, clientX: 160, clientY: 260 });
  await expect(canvas.getByRole("button", { name: "125%" })).toBeVisible();
  await canvas.getByRole("button", { name: "专注模式" }).press("Enter");
  await expect(canvas.getByRole("button", { name: "退出专注" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(surface).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.press("Enter");
  await canvas.getByRole("button", { name: "返回" }).click();
  await expect(trigger).toBeFocused();
});

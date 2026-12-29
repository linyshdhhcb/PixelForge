import { expect, test } from "@playwright/test";
import { createdProjectId, mockStudioApi } from "./studio-fixture";

const project = "/studio/projects/" + createdProjectId + "/agent";
const storageKey = "pf:studio:interrupted:1:" + createdProjectId;

test.beforeEach(async ({ page }) => {
  await mockStudioApi(page);
  await page.route("**/generation/capabilities", route => route.fulfill({ json: { voxel: true } }));
});

test("重装骑士按用户选择生成，模型需求先提示，切换保留原文和各类草稿", async ({ page }) => {
  const orders: unknown[] = [];
  await page.route("**/release/intake", route => {
    orders.push(route.request().postDataJSON());
    return route.fulfill({ status: 422, json: { code: "validation_failed", details: { reason: "voxel_style" } } });
  });
  await page.goto(project);
  const studio = page.locator(".pf-studio-lab");
  const field = studio.getByLabel("创作需求");
  const type = studio.getByLabel("素材类型");
  const submit = studio.locator("footer .ws-primary");
  const guide = studio.locator(".ws-prompt-guide");
  await field.fill("重装骑士");
  await expect(submit).toBeEnabled();
  await field.fill("体素重装骑士");
  await expect(submit).toBeDisabled();
  await field.press("Enter");
  await expect(guide).toContainText("可编辑模型");
  const transfer = guide.getByRole("button", { name: "切换到3D 体素" });
  await expect(transfer).toBeInViewport({ ratio: 1 });
  await transfer.click();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("体素重装骑士");
  await expect(type).toHaveValue("0");
  await expect(submit).toBeEnabled();
  await field.fill("重装骑士待机动画");
  await expect(guide).toContainText("只支持静态");
  await expect(submit).toBeDisabled();
  await field.press("Enter");
  await guide.getByRole("button", { name: "切换到动画" }).click();
  await expect(field).toHaveValue("重装骑士待机动画");
  await expect(type).toHaveValue("2");
  await expect(submit).toBeEnabled();
  await type.selectOption("1");
  await expect(field).toHaveValue("体素重装骑士");
  await expect(guide.getByRole("button")).toHaveCount(0);
  await field.fill("1. 骑士 | 重装\n2. 骏马 | 银甲");
  await expect(guide).toContainText("首页");
  await field.press("Enter");
  await type.selectOption("0");
  await expect(field).toHaveValue("重装骑士待机动画");
  await field.fill("重装骑士，不要动画");
  await expect(submit).toBeEnabled();
  expect(orders).toHaveLength(0);
  await submit.click();
  await expect(studio.locator(".ws-notice")).toContainText("至少两种可用颜色");
  await expect(field).toHaveValue("重装骑士，不要动画");
  expect(orders).toEqual([{
    prompt: "重装骑士，不要动画", locale: "zh-CN", productionMode: "agent", voxel: { grid: 48, cellPx: 128 }, autoGenerate: true,
  }]);
  expect(await page.evaluate(key => sessionStorage.getItem(key), storageKey)).toBeNull();
});

test("voxel-style sprite remains 2D, explicit model output and animation get guidance in English", async ({ page }) => {
  const orders: unknown[] = [];
  await page.route("**/release/intake", route => {
    orders.push(route.request().postDataJSON());
    return route.fulfill({ status: 400, json: { code: "validation_failed" } });
  });
  await page.goto(project);
  await page.locator(".pf-language-select").selectOption("en");
  const studio = page.locator(".pf-studio-lab");
  const field = studio.getByRole("textbox", { name: "Prompt" });
  const submit = studio.locator("footer .ws-primary");
  await field.fill("3D armored knight");
  await expect(submit).toBeEnabled();
  await field.fill("Animated armored knight");
  await expect(submit).toBeDisabled();
  await expect(field).toHaveAccessibleDescription(/Choose Animation/);
  await field.fill("Voxel-style knight sprite and a GLB");
  await expect(submit).toBeDisabled();
  await expect(field).toHaveAccessibleDescription(/Choose 3D voxel/);
  await field.fill("Animated voxel model");
  await expect(submit).toBeDisabled();
  await expect(field).toHaveAccessibleDescription(/3D voxels are static/);
  await field.fill("2D 体素风重装骑士");
  await expect(submit).toBeEnabled();
  await field.fill("Voxel-style knight sprite");
  await expect(field).toHaveAccessibleDescription(/Model usage/);
  await field.press("Enter");
  await expect(studio.locator(".ws-notice")).toContainText("Submit lists from Home");
  await expect(field).toHaveValue("Voxel-style knight sprite");
  expect(orders).toEqual([{
    prompt: "One static pixel asset. Voxel-style knight sprite", locale: "en", productionMode: "agent",
    requestedForm: "still", autoGenerate: true,
  }]);
});

test("旧版未确认请求跨语言重试使用原编号和原文，已停止任务解释原因并保留草稿", async ({ page }) => {
  const brief = { prompt: "单件静态二维精灵。体素重装骑士", locale: "zh-CN", productionMode: "agent", requestedForm: "still" };
  const key = "8d417315-07bc-4823-94fc-3bd18c0759f6";
  const calls: unknown[] = [];
  await page.route("**/release/intake", route => {
    const request = route.request();
    calls.push({ key: request.headers()["idempotency-key"], body: request.postDataJSON() });
    return route.fulfill({ status: 202, json: { creationId: "job_legacy" } });
  });
  await page.route("**/jobs/job_legacy", route => route.fulfill({ json: {
    job: { state: "failed", request: { type: "workspace-creation/1", brief },
      error: { code: "validation_failed", details: { reason: "voxel_multiple" } } },
  } }));
  await page.goto(project);
  await page.evaluate(async ({ projectId, brief, storageKey, key }) => {
    const payload = JSON.stringify({ projectId, brief });
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
    sessionStorage.setItem("pf:intake:" + projectId + ":" + Array.from(new Uint8Array(digest)).join("."), key);
    sessionStorage.setItem(storageKey, JSON.stringify({ kind: 1, resolution: "48", text: "体素重装骑士", locale: "zh-CN" }));
  }, { projectId: createdProjectId, brief, storageKey, key });
  await page.reload();
  const studio = page.locator(".pf-studio-lab");
  await expect(studio.locator(".ws-notice")).toContainText("提交未确认");
  await page.locator(".pf-language-select").selectOption("en");
  const field = studio.getByRole("textbox", { name: "Prompt" });
  await expect(field).toHaveValue("体素重装骑士");
  await field.press("Enter");
  await expect(studio.locator(".ws-notice")).toContainText("one static voxel character");
  expect(calls).toEqual([{ key, body: { ...brief, autoGenerate: true } }]);
  await studio.locator(".ws-notice").getByRole("button", { name: "Dismiss" }).click();
  await expect(field).toHaveValue("体素重装骑士");
  await expect(studio.locator("footer .ws-primary")).toBeDisabled();
});

test("提交未知沿用原编号，确认拒绝后只保留可编辑原文", async ({ page }) => {
  const keys: string[] = [];
  await page.route("**/release/intake", route => {
    keys.push(route.request().headers()["idempotency-key"]!);
    return keys.length === 1
      ? route.fulfill({ status: 409, json: { code: "submission_uncertain" } })
      : route.fulfill({ status: 422, json: { code: "capability_missing" } });
  });
  await page.goto(project);
  const field = page.locator(".pf-studio-lab").getByLabel("创作需求");
  const notice = page.locator(".ws-notice");
  await field.fill("重装骑士");
  await field.press("Enter");
  await expect(notice).toContainText("提交未确认");
  await page.reload();
  await expect(field).toHaveValue("重装骑士");
  await field.press("Enter");
  await expect(notice).toContainText("本机暂不支持");
  await expect(field).toHaveValue("重装骑士");
  expect(keys[0]).toBeTruthy();
  expect(keys).toEqual([keys[0], keys[0]]);
  expect(await page.evaluate(key => sessionStorage.getItem(key), storageKey)).toBeNull();
});

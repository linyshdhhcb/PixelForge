import { expect, test } from "@playwright/test";
import { createdProjectId, fixtureSummary, mockStudioApi, plan, recentProject } from "./studio-fixture";

const project = "/studio/projects/" + createdProjectId + "/agent";
test.beforeEach(async ({ page }) => {
  await mockStudioApi(page);
  await page.route("**/api/v1/generation/capabilities", route => route.fulfill({ json: { voxel: true } }));
});

test("首页按确认方式与实际选项说明交付，不从提示词猜尺寸或数量", async ({ page }) => {
  const writes: string[] = [];
  page.on("request", request => {
    if (request.method() === "POST") writes.push(request.url());
  });
  await page.goto("/");
  const details = page.locator("#pf-launch-summary");
  await page.getByRole("textbox", { name: "描述你的游戏素材需求" }).fill("画 17 个 128 像素道具");
  await expect(details).toContainText("数量待规划");
  await expect(details).toContainText("尺寸与透明度待确认");
  await expect(details).not.toContainText("17");
  await details.locator("summary").click();
  await expect(details.getByText(/尺寸与透明度待确认/)).toBeVisible();
  await page.getByRole("button", { name: "生成设置" }).click();
  await page.getByRole("checkbox", { name: /先确认方案/ }).check();
  await expect(details).toContainText("规划可能收费，确认后再绘制");
  await page.getByRole("radio", { name: "3D 体素" }).check();
  await page.locator("[name=voxelGrid]").selectOption("48");
  await expect(details).toContainText("网格档位 48 · 单格 64 px");
  await page.locator("[name=voxelCellPx]").selectOption("128");
  await expect(details).toContainText("单格 128 px · 预计 VOX / GLB / 八向图");
  await expect(details).toContainText("金额未知");
  await page.locator(".pf-language-select").selectOption("en");
  await expect(details).toContainText("Grid preset 48");
  await expect(details).toContainText("Visibility unconfirmed");
  expect(writes).toEqual([]);
});

test("工作台快捷词只填草稿，输入法不提交，回车和点击共用提交锁", async ({ page }) => {
  const orders: unknown[] = [];
  await page.route("**/release/intake", route => {
    orders.push(route.request().postDataJSON());
    return route.fulfill({ status: 202, json: { creationId: "job_launch_details" } });
  });
  await page.route("**/jobs/job_launch_details", route => route.fulfill({
    json: { job: { state: "running", request: { type: "workspace-creation/1" } } },
  }));
  await page.goto(project);
  const studio = page.locator(".pf-studio-lab");
  const field = studio.getByRole("textbox", { name: "创作需求" });
  const kind = studio.getByLabel("素材类型");
  const details = studio.locator(".ws-launch-details");
  await expect(details).toContainText("目标 1 件 2D 静态精灵");
  await expect(details).toContainText("公开范围待确认");
  await kind.selectOption("0");
  await expect(details).toContainText("网格档位 48 · 单格 128 px");
  await studio.getByLabel("体素规格").selectOption("32");
  await expect(details).toContainText("网格档位 32 · 单格 64 px");
  await kind.selectOption("2");
  await studio.locator("footer .tile").click();
  await expect(field).toHaveValue("生成火苗循环动画");
  await expect(details).toContainText("逐帧动画 · 帧数、尺寸与透明度待规划");
  await expect(details).toBeInViewport({ ratio: 1 });
  await expect(studio.locator("footer .ws-primary")).toHaveAccessibleDescription(/金额未知/);
  await field.evaluate(node => {
    node.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    node.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    node.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
  });
  await expect(field).toHaveValue("生成火苗循环动画");
  expect(orders).toHaveLength(0);
  await field.evaluate(node => {
    const submit = node.closest("footer")!.querySelector<HTMLButtonElement>(".ws-primary")!;
    node.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    submit.click();
  });
  await expect(page).toHaveURL(/creationId=job_launch_details/);
  expect(orders).toHaveLength(1);
  expect(orders[0]).toMatchObject({ requestedForm: "clip", productionMode: "agent", autoGenerate: true });
});

test("已选版本的本地快捷词给出目标与成本，填写期间不提交修改", async ({ page, isMobile }) => {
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
  await page.route("**/assets/ast_closed/revisions", route => route.fulfill({
    json: { revisions: [{ id: "rev_closed", status: "approved", number: 3 }] },
  }));
  const writes: string[] = [];
  page.on("request", request => {
    if (request.method() === "POST" && /studio-edits|revision-plans|release\/intake/.test(request.url())) {
      writes.push(request.url());
    }
  });
  await page.goto(project);
  const studio = page.locator(".pf-studio-lab");
  const details = studio.locator(".ws-launch-details");
  await expect(details).toContainText("铜边宝箱");
  await expect(details).toContainText("V3");
  await expect(details).toContainText("16 × 16 px");
  await expect(details).toContainText("不调用模型");
  if (isMobile) await studio.getByRole("button", { name: "详情", exact: true }).click();
  await studio.getByRole("button", { name: "暖橙", exact: true }).click();
  await expect(studio.locator("textarea")).toHaveValue("暖橙");
  await expect(studio.locator("textarea")).toBeFocused();
  expect(writes).toEqual([]);
  await page.locator(".pf-language-select").selectOption("ko");
  await expect(page.locator("html")).toHaveAttribute("lang", "ko");
  if (isMobile) await studio.locator(".ws-bar .mobile").click();
  await studio.getByRole("button", { name: "호박색", exact: true }).click();
  await expect(studio.locator("textarea")).toHaveValue("호박색");
  await page.locator(".pf-language-select").selectOption("ja");
  await expect(page.locator("html")).toHaveAttribute("lang", "ja");
  expect(writes).toEqual([]);
  const edits: unknown[] = [];
  await page.route("**/assets/ast_closed/studio-edits", route => {
    edits.push(route.request().postDataJSON());
    return route.fulfill({ json: { id: "rev_candidate" } });
  });
  await studio.locator("footer .ws-primary").click();
  await expect.poll(() => edits).toEqual([{ sourceRevisionId: "rev_closed", action: "amber" }]);
});

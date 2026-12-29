import { expect, test } from "@playwright/test";
import type { PixelEnginePreference, SlotOutput } from "../../src/contracts/asset-plan";
import { createdProjectId, fixtureSummary, mockStudioApi, plan, recentProject } from "./studio-fixture";

test("选择下一份计划的像素引擎，并下载当前修订的 Aseprite 源文件", async ({ page, isMobile }, info) => {
  await mockStudioApi(page);
  let preference: PixelEnginePreference = "auto";
  let launchPreference: string | undefined;
  const project = { ...recentProject, id: createdProjectId };
  const engine = { id: "aseprite", version: "aseprite/pebbly-0.8.5+agent-art.1", reason: "fixture", modelRuns: 1, outputBytes: 65536 };
  const slot = { ...plan.slots[0]!, engine };
  const output: SlotOutput = {
    assetId: "ast_native", revisionId: "rev_native", fileId: "file_native_png", width: 32, height: 32,
    sha256: "b".repeat(64), bytes: 170, title: "罗盘",
    sourceFiles: [{ format: "aseprite", fileId: "file_native_source", sha256: "c".repeat(64), bytes: 510 }],
  };
  await page.route("**/api/v1/generation/pixel-engines", route => route.fulfill({ json: { aseprite: { available: true } } }));
  await page.route("**/api/v1/projects/launch", route => {
    launchPreference = route.request().postDataJSON().pixelEnginePreference;
    preference = "aseprite";
    return route.fulfill({ status: 201, json: { project } });
  });
  await page.route("**/generation/workspace-summary?*", route => {
    const summary = fixtureSummary(project);
    return route.fulfill({ json: { ...summary, project: { ...summary.project, pixelEnginePreference: preference },
      latest: { planId: "apn_native", plan: { ...plan, slots: [slot] }, prompt: "一枚黄铜罗盘", model: "fixture" },
      totals: { planned: 1, generated: 1, passed: 1, pending: 0, failed: 0 },
      variants: [{ id: slot.id, planId: "apn_native", slot, status: "passed", artifact: output,
        originalRevisionId: output.revisionId, hasCandidate: false, runId: null, automatic: false }],
    } });
  });
  await page.route("**/pixel-engine", route => {
    const change = route.request().postDataJSON();
    expect(change.expectedPreference).toBe("aseprite");
    preference = change.preference;
    return route.fulfill({ json: { project: { ...project, pixelEnginePreference: preference } } });
  });
  await page.route(url => url.pathname.endsWith("/media/file_native_source/download"), route => {
    expect(new URL(route.request().url()).searchParams.get("format")).toBe("aseprite");
    return route.fulfill({ body: "source fixture", contentType: "application/octet-stream",
      headers: { "content-disposition": 'attachment; filename="rev_native.aseprite"' } });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "生成设置" }).click();
  const enginePicker = page.getByRole("combobox", { name: "像素引擎" });
  await expect(enginePicker).toHaveText("Aseprite");
  await expect(enginePicker).toHaveAttribute("title", "像素引擎 · Aseprite");
  if (isMobile) await enginePicker.tap();
  else await enginePicker.press("ArrowDown");
  const defaultOption = page.getByRole("option", { name: "Aseprite", exact: true });
  await expect(defaultOption).toHaveAttribute("data-state", "checked");
  await page.screenshot({ path: info.outputPath("home-pixel-engine-menu.png") });
  if (isMobile) await defaultOption.tap();
  else await page.keyboard.press("Escape");
  await expect(enginePicker).toHaveAttribute("aria-expanded", "false");
  await page.locator("#create textarea").fill("一枚黄铜罗盘");
  const launch = page.locator("#create button[type=submit]");
  if (isMobile) await launch.tap();
  else await launch.click();
  await expect(page).toHaveURL(new RegExp(createdProjectId + "/scope"));
  expect(launchPreference).toBe("aseprite");
  await expect(page.getByRole("combobox", { name: "像素引擎" })).toHaveValue("aseprite");
  await page.getByRole("combobox", { name: "像素引擎" }).selectOption("pixelbolt");
  await page.getByRole("button", { name: "保存引擎偏好" }).click();
  await expect(page.getByText("已保存，下一份计划生效。")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("combobox", { name: "像素引擎" })).toHaveValue("pixelbolt");

  await page.goto("/studio/projects/" + createdProjectId + "/delivery");
  const button = page.getByRole("button", { name: "下载 Aseprite 源文件" });
  const response = page.waitForResponse(result => new URL(result.url()).pathname.endsWith("/file_native_source/download"));
  const [download] = await Promise.all([page.waitForEvent("download"), isMobile ? button.tap() : button.click()]);
  expect((await response).ok()).toBe(true);
  expect(download.suggestedFilename()).toBe("rev_native.aseprite");
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath("aseprite-delivery.png"), fullPage: true });
});

test("首页检测不到 Aseprite 时回退为自动选择，可以改用 Pixelbolt", async ({ page, isMobile }) => {
  await mockStudioApi(page);
  await page.route("**/api/v1/generation/pixel-engines", route =>
    route.fulfill({ json: { aseprite: { available: false } } }));
  await page.goto("/");
  await page.getByRole("button", { name: "生成设置" }).click();
  const enginePicker = page.getByRole("combobox", { name: "像素引擎" });
  await expect(enginePicker).toHaveText("自动选择");
  if (isMobile) await enginePicker.tap();
  else await enginePicker.click();
  await expect(page.getByRole("option", { name: "Aseprite（当前不可用）" })).toBeDisabled();
  const alternative = page.getByRole("option", { name: "Pixelbolt", exact: true });
  if (isMobile) await alternative.tap();
  else await alternative.click();
  await expect(enginePicker).toHaveText("Pixelbolt");
  const editor = page.getByRole("textbox", { name: "描述你的游戏素材需求" });
  await editor.fill("像素灯笼");
  const request = page.waitForRequest("**/api/v1/projects/launch");
  await editor.press("Enter");
  expect((await request).postDataJSON()).toMatchObject({ pixelEnginePreference: "pixelbolt" });
  await expect(page).toHaveURL(new RegExp(createdProjectId + "/scope"));
});

import { expect, test, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createdProjectId, fixtureSummary, mockStudioApi, plan, recentProject } from "./studio-fixture";

const base = "/api/v1/projects/" + createdProjectId;
const revision = "rev_" + "ab".repeat(35);
const idle = readFileSync("public/samples/idle.png");
const cottage = readFileSync("public/samples/cottage.png");
const glb = readFileSync("public/samples/cottage.glb");
const digest = (file: Buffer) => createHash("sha256").update(file).digest("hex");

async function openExport(page: Page, mode: "clip" | "short" | "voxel" | "incomplete") {
  await mockStudioApi(page);
  const model = mode === "voxel" || mode === "incomplete";
  const frames = Array.from({ length: 4 }, (_, index) => ({
    name: "idle" + index, rect: [index * 32, 0, 32, 32] as [number, number, number, number],
    durationMs: mode === "short" && index === 2 ? 9 : 330,
  }));
  const views = Array.from({ length: 8 }, (_, i) => ({ yaw: i * 45, rect: [i * 128, 0, 128, 128] }));
  const metadata = Buffer.from(JSON.stringify(model ? { frames: views } : { preview: { kind: "animation", frames } }));
  const title = "样例预检" + "LongAssetName".repeat(6);
  const modelFiles = [
    { fileId: "glb", format: "glb" as const, bytes: glb.length, sha256: digest(glb) },
    { fileId: "vox", format: "vox" as const, bytes: 73880, sha256: "a".repeat(64) },
    { fileId: "recipe", format: "voxel-recipe" as const, bytes: 1328, sha256: "b".repeat(64) },
  ];
  const summary = fixtureSummary({ ...recentProject, id: createdProjectId }, {
    variants: [{
      id: "sample", planId: "plan_sample", slot: plan.slots[0]!, status: "passed", runId: "job", automatic: false,
      originalRevisionId: revision, hasCandidate: false, error: null,
      artifact: {
        assetId: "sample", revisionId: revision, title, fileId: "primary", metadataFileId: "metadata",
        metadataBytes: metadata.length, metadataSha256: digest(metadata), width: 128,
        ...(model ? {
          height: 128, bytes: 1400, sha256: "c".repeat(64),
          modelFiles: mode === "incomplete" ? modelFiles.slice(0, 2) : modelFiles,
          auxiliary: [{ fileId: "atlas", key: "atlas" as const, width: 1024, height: 128, bytes: cottage.length, sha256: digest(cottage) }],
        } : {
          height: 32, bytes: idle.length, sha256: digest(idle),
          preview: { kind: "animation" as const, frames, playback: "loop" as const },
        }),
      },
    }],
    totals: { planned: 1, generated: 1, passed: 1, pending: 0, failed: 0 },
  });
  await page.route("**" + base + "/generation/workspace-summary**", route => route.fulfill({ json: summary }));
  await page.route("**" + base + "/generation/workspace-activity**", route => route.fulfill({
    contentType: "text/event-stream", body: "retry: 5000\ndata: " + JSON.stringify(summary) + "\n\n",
  }));
  await page.route("**" + base + "/assets/sample/revisions", route => route.fulfill({
    json: { revisions: [{ id: revision, status: "approved", number: 7 }] },
  }));
  await page.route("**" + base + "/media/metadata", route => route.fulfill({ contentType: "application/json", body: metadata }));
  await page.route("**" + base + "/media/primary", route => route.fulfill({ contentType: "image/png", body: idle }));
  await page.route("**" + base + "/media/atlas", route => route.fulfill({ contentType: "image/png", body: cottage }));
  const requests: string[] = [];
  page.on("request", request => {
    if (request.url().includes("/download?") || request.method() === "POST") requests.push(request.url());
  });
  await page.goto("/studio/projects/" + createdProjectId + "/agent?slotId=sample");
  if (!model) await page.locator(".ws-strip button").nth(2).click();
  const trigger = page.locator(".ws-bar .ws-primary");
  await expect(trigger).toBeEnabled();
  await trigger.press("Enter");
  const dialog = page.locator(".ws-export");
  await expect(dialog).toBeVisible();
  return { dialog, trigger, details: dialog.locator(".pf-delivery-details"), format: dialog.getByLabel("文件格式"), requests, metadata };
}

test("预检保留目标修订、帧及真实字节数，窄屏长文件名换行，关闭恢复焦点", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  const { dialog, trigger, details, format, requests, metadata } = await openExport(page, "clip");
  await expect(dialog).toContainText("V7");
  await expect(dialog).toContainText("第 3 / 4");
  await expect(details).toContainText(revision + "-frame-3.png");
  await expect(details).toContainText("330 ms");
  await expect(details).toContainText("导出后可知");
  await expect(details).toContainText(idle.length + " B");
  expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  await format.selectOption("animation.gif");
  await expect(details).toContainText("10 ms");
  await format.selectOption("metadata.json");
  await expect(details).toContainText(metadata.length + " B");
  expect(requests).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await page.locator(".pf-language-select").selectOption("en");
  await trigger.press("Enter");
  await expect(details).toContainText("Known after export");
  await expect(details).toContainText(revision + "-frame-3.png");
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(trigger).toBeFocused();
  expect(requests).toEqual([]);
});

test("过短帧不提供 GIF，切换文件后旧响应不能触发下载", async ({ page }) => {
  const { dialog, details, format, requests, metadata } = await openExport(page, "short");
  await expect(format.locator('option[value="animation.gif"]')).toHaveCount(0);
  await expect(details).toContainText("第 3 帧不足 10 ms");
  expect(requests).toEqual([]);
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/media/primary/download?format=png", async route => {
    await hold;
    await route.fulfill({ contentType: "image/png", body: idle });
  });
  await page.route("**/media/metadata/download?format=json", route => route.fulfill({ contentType: "application/json", body: metadata }));
  const names: string[] = [];
  page.on("download", file => names.push(file.suggestedFilename()));
  const pending = page.waitForRequest("**/media/primary/download?format=png");
  await dialog.getByRole("button", { name: "下载 PNG" }).click();
  await pending;
  await format.selectOption("metadata.json");
  release();
  const [download] = await Promise.all([
    page.waitForEvent("download"), dialog.getByRole("button", { name: "下载 JSON" }).click(),
  ]);
  expect(readFileSync(await download.path())).toEqual(metadata);
  expect(names).toEqual([revision + "-metadata.json"]);
});

test("体素 ZIP 预检与项目封面分开，模型大小来自所选文件", async ({ page }) => {
  const { details, format, requests } = await openExport(page, "voxel");
  await expect(format).toHaveValue("voxel.zip");
  await format.selectOption("model.glb");
  await expect(details).toContainText("289,356 B");
  await format.selectOption("voxel.zip");
  await expect(details).toContainText(revision + "-voxel.zip");
  await expect(details).toContainText("单件体素 ZIP 含 VOX、GLB");
  await expect(details).toContainText("项目包仅含封面");
  expect(requests).toEqual([]);
});

test("体素缺件时不提供下载，预检不创建任务", async ({ page }) => {
  const { dialog, format, requests } = await openExport(page, "incomplete");
  await expect(dialog.getByRole("alert")).toContainText("体素文件不完整");
  await expect(format).toBeDisabled();
  await expect(dialog.locator(".ws-primary")).toBeDisabled();
  expect(requests).toEqual([]);
});

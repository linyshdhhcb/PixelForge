import { expect, test, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { decode, encode } from "fast-png";
import { createdProjectId, fixtureSummary, mockStudioApi, plan, recentProject } from "./studio-fixture";

const colors = [[243, 104, 47], [76, 227, 169], [102, 156, 248], [247, 208, 99]];
const base = "/api/v1/projects/" + createdProjectId;

async function animation(page: Page, width = 64, revisions?: () => unknown[]) {
  await mockStudioApi(page);
  const data = new Uint8Array(width * 16 * 4);
  const frames = colors.map((color, i) => {
    for (let y = 2; y < 14; y++) for (let x = 2; x < 14; x++) {
      data.set([...color, 255], (y * width + i * 16 + x) * 4);
    }
    return { name: "frame-" + i, durationMs: 150, rect: [i * 16, 0, 16, 16] as [number, number, number, number] };
  });
  const png = Buffer.from(encode({ width, height: 16, channels: 4, data }));
  const sha256 = createHash("sha256").update(png).digest("hex");
  const slot = plan.slots[0]!;
  const summary = fixtureSummary({ ...recentProject, id: createdProjectId }, {
    variants: [{
      id: "clip", planId: "plan_art", status: "passed", runId: "job_art",
      slot: { ...slot, spec: { ...slot.spec, name: "火焰循环", form: "clip" } },
      originalRevisionId: "rev_art", hasCandidate: false, automatic: false, error: null,
      artifact: {
        assetId: "asset_art", revisionId: "rev_art", fileId: "art", title: "火焰循环",
        sha256, bytes: png.length, width, height: 16, preview: { kind: "animation", playback: "loop", frames },
      },
    }],
    totals: { planned: 1, generated: 1, passed: 1, pending: 0, failed: 0 },
  });
  await page.route("**" + base + "/generation/workspace-summary**", route => route.fulfill({ json: summary }));
  await page.route("**" + base + "/generation/workspace-activity**", route => route.fulfill({
    contentType: "text/event-stream", body: "retry: 5000\ndata: " + JSON.stringify(summary) + "\n\n",
  }));
  await page.route("**" + base + "/assets/asset_art/revisions", route => route.fulfill({
    json: { revisions: revisions?.() ?? [{ id: "rev_art", status: "approved", number: 1 }] },
  }));
  const media = { body: png, contentType: "image/png" };
  const transport = { status: 200, requests: 0, downloads: 0 };
  page.on("download", () => transport.downloads++);
  await page.route("**" + base + "/media/art", route => route.fulfill(media));
  await page.route("**" + base + "/media/art/download?format=png", route => {
    transport.requests++;
    return route.fulfill(transport.status === 200 ? media : { status: transport.status });
  });
  await page.goto("/studio/projects/" + createdProjectId + "/agent?slotId=clip");
  await page.locator(".ws-strip button").nth(2).click();
  return { png, transport };
}

test("场景使用当前帧与色板，参考图不进入透明 PNG，已有构图保持原姿态", async ({ page, isMobile }) => {
  const { png, transport } = await animation(page);
  const studio = page.locator(".pf-studio-lab");
  if (isMobile) await studio.getByRole("button", { name: "详情" }).click();
  await expect(studio.locator(".swatch").first()).toHaveAttribute("title", "#669cf8");
  if (isMobile) await page.keyboard.press("Escape");

  const open = () => page.getByRole("button", { name: "无限画布", exact: true }).click();
  await open();
  const board = page.locator(".pf-board");
  const layers = board.locator("[data-layer] canvas");
  await expect(layers.first()).toHaveAttribute("data-frame", "2");
  const reference = board.locator("input[type=file]");
  await reference.setInputFiles({ name: "invalid.png", mimeType: "image/png", buffer: Buffer.from("invalid") });
  await expect(board.locator("output")).toContainText("5 MB");
  await reference.setInputFiles({ name: "reference.png", mimeType: "image/png", buffer: png });
  await expect(board.getByText("背景不导出")).toBeVisible();
  const save = board.getByRole("button", { name: "导出", exact: true });
  transport.status = 403;
  await save.click();
  await expect(board.locator("output")).toContainText("下载权限");
  expect(transport.downloads).toBe(0);
  transport.status = 200;
  const [download] = await Promise.all([page.waitForEvent("download"), save.click()]);
  const image = decode(readFileSync(await download.path()));
  expect([image.width, image.height]).toEqual([160, 160]);
  expect(image.data[3]).toBe(0);
  const center = 4 * (80 * image.width + 80);
  expect(Array.from(image.data.slice(center, center + 4))).toEqual([...colors[2]!, 255]);

  await board.getByRole("button", { name: "素材", exact: true }).click();
  await board.getByRole("button", { name: "火焰循环" }).click();
  await expect(layers.nth(1)).toHaveAttribute("data-frame", "2");
  await board.getByRole("button", { name: "返回" }).click();
  await studio.locator(".ws-strip button").nth(1).click();
  await expect(studio.locator(".swatch").first()).toHaveAttribute("title", "#4ce3a9");
  await open();
  await expect(layers).toHaveCount(2);
  await expect(layers.first()).toHaveAttribute("data-frame", "2");
});

test("工作台区分尺寸、授权及文件错误，重试保留选择", async ({ page }) => {
  // 2064 × 4 exceeds the 8192 px side limit. Any single frame remains valid.
  const { transport } = await animation(page, 2064);
  await page.getByRole("button", { name: "导出", exact: true }).click();
  const dialog = page.locator(".ws-export");
  const format = dialog.getByLabel("文件格式");
  const scale = dialog.getByLabel("输出倍率");
  const alert = dialog.getByRole("alert");
  const save = dialog.getByRole("button", { name: "下载 PNG" });
  await format.selectOption({ label: "完整序列图 PNG" });
  await scale.selectOption("4");
  await expect(save).toBeDisabled();
  await save.evaluate(button => (button as HTMLButtonElement).click());
  await expect(alert).toContainText("尺寸超限");
  expect(transport.requests).toBe(0);
  await scale.selectOption("2");
  await expect(save).toBeEnabled();
  await expect(alert).toHaveCount(0);
  await scale.selectOption("4");
  await format.selectOption({ label: "原图 PNG" });
  transport.status = 404;
  await save.click();
  await expect(alert).toContainText("文件已不可用");
  transport.status = 403;
  await save.click();
  await expect(alert).toContainText("下载权限");
  await format.selectOption({ label: "当前帧 PNG" });
  await save.click();
  await expect(alert).toContainText("下载权限");
  await expect(scale).toHaveValue("4");
  expect(transport.downloads).toBe(0);
  transport.status = 200;
  const [download] = await Promise.all([page.waitForEvent("download"), save.click()]);
  expect(download.suggestedFilename()).toBe("rev_art-frame-3.png");
  const image = decode(readFileSync(await download.path()));
  expect([image.width, image.height]).toEqual([64, 64]);
  const center = 4 * (32 * image.width + 32);
  expect(Array.from(image.data.slice(center, center + 4))).toEqual([...colors[2]!, 255]);
});

test("W01 历史版使用自己的文件与帧，缺件和跨项目版本不借用当前版", async ({ page, isMobile }) => {
  const oldPng = Buffer.from(encode({ width: 16, height: 8, channels: 4, data: new Uint8Array(512).fill(255) }));
  const file = {
    fileKey: "prop", id: "old.png", metadata: { width: 16, height: 8 }, mime: "image/png",
    sha256: createHash("sha256").update(oldPng).digest("hex"), bytes: oldPng.length,
  };
  const frames = [0, 1].map(i => ({ name: "old-" + i, durationMs: 120, rect: [i * 8, 0, 8, 8] }));
  const old = {
    id: "old", status: "approved", number: 1, assetId: "asset_art", projectId: createdProjectId,
    technicalReport: { raster: { preview: { kind: "animation", playback: "loop", frames } } },
  };
  let recovered = false;
  const writes: unknown[] = [];
  const { transport } = await animation(page, 64, () => [
    { ...old, files: recovered ? [file] : [] },
    { id: "rev_art", number: 2, status: "approved" },
    { ...old, id: "foreign", number: 3, projectId: "other", files: [file] },
  ]);
  await page.route("**" + base + "/media/old.png*", route => route.fulfill({ body: oldPng, contentType: "image/png" }));
  await page.route("**" + base + "/media/old.png/download?format=png", route =>
    route.fulfill({ body: oldPng, contentType: "image/png" }));
  await page.route("**" + base + "/assets/asset_art/reviews", route => {
    writes.push(route.request().postDataJSON());
    return route.fulfill({ status: 409, json: { error: { code: "conflict" } } });
  });
  const studio = page.locator(".pf-studio-lab");
  const exportButton = studio.getByRole("button", { name: "导出", exact: true });
  const versions = studio.getByLabel("版本记录");
  const details = async () => {
    if (isMobile) await studio.getByRole("button", { name: "详情" }).click();
  };
  const leave = async () => { if (isMobile) await page.keyboard.press("Escape"); };
  await details();
  await expect(versions.locator("option")).toHaveCount(2);
  await versions.selectOption("old");
  await leave();
  await expect(exportButton).toBeDisabled();
  await expect(studio.locator(".ws-hero")).toHaveCount(0);
  await expect(studio.locator("footer .ws-target")).toContainText("火焰循环");
  recovered = true;
  await studio.locator(".ws-stage").getByRole("button", { name: /重试/ }).click();
  await expect(studio.locator(".ws-strip button")).toHaveCount(2);
  await studio.locator(".ws-strip button").last().click();
  await expect(studio.locator(".ws-hero")).toHaveAttribute("width", "8");
  await exportButton.click();
  const dialog = page.locator(".ws-export");
  await expect(dialog).toContainText("V1");
  const [download] = await Promise.all([
    page.waitForEvent("download"), dialog.getByRole("button", { name: "下载 PNG" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("old-frame-2.png");
  const result = decode(readFileSync(await download.path()));
  expect([result.width, result.height, transport.requests]).toEqual([8, 8, 0]);
  await details();
  await studio.getByRole("button", { name: /恢复版本/ }).click();
  await expect(studio.getByText(/采用失败/)).toBeVisible();
  expect(writes).toEqual([{ revisionId: "old", expectedActiveRevisionId: "rev_art", decision: "promote" }]);
  await versions.selectOption("rev_art");
  await leave();
  await expect(studio.locator(".ws-hero")).toHaveAttribute("data-frame", "2");
});

test("W01 候选不能下载，对照当前原版时不允许编辑或采用", async ({ page, isMobile }) => {
  const posts: string[] = [];
  const { png } = await animation(page, 64, () => [
    { id: "rev_art", status: "approved", number: 1 },
    {
      id: "draft", status: "candidate", predecessorId: "rev_art", number: 2,
      files: [{ id: "draft.png", fileKey: "prop", mime: "image/png", metadata: { width: 64, height: 16 },
        sha256: "b".repeat(64), bytes: 300 }],
      technicalReport: { workspaceEdit: { strategy: "studio-ice", output: { preview: {
        kind: "animation", playback: "loop", frames: [{ name: "first", rect: [0, 0, 16, 16], durationMs: 100 }],
      } } } },
    },
  ]);
  page.on("request", r => { if (r.method() === "POST") posts.push(r.url()); });
  await page.route("**" + base + "/media/draft.png", r => r.fulfill({ body: png, contentType: "image/png" }));
  const studio = page.locator(".pf-studio-lab");
  if (isMobile) await studio.getByRole("button", { name: "详情" }).click();
  await studio.getByLabel("版本记录").selectOption("draft");
  await expect(studio.getByRole("button", { name: /采用候选/ })).toBeEnabled();
  if (isMobile) await page.keyboard.press("Escape");
  await expect(studio.getByRole("button", { name: "导出", exact: true })).toBeDisabled();
  await expect(studio.locator(".ws-hero")).toHaveAttribute("data-frame", "0");
  await studio.getByRole("button", { name: "对比原版" }).click();
  await expect(studio.locator(".ws-hero")).toHaveAttribute("data-frame", "2");
  await expect(studio.getByRole("button", { name: "精修", exact: true })).toHaveCount(0);
  await studio.locator(".ws-stage").dblclick();
  await expect(page.locator(".pf-retouch")).toHaveCount(0);
  if (isMobile) await studio.getByRole("button", { name: "详情" }).click();
  await expect(studio.getByRole("button", { name: /采用候选/ })).toHaveCount(0);
  await expect(studio.getByRole("button", { name: "暖橙", exact: true })).toBeDisabled();
  expect(posts).toEqual([]);
});

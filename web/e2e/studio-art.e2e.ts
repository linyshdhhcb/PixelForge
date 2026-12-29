import { expect, test, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { decode, encode } from "fast-png";
import { createdProjectId, fixtureSummary, mockStudioApi, plan, recentProject } from "./studio-fixture";

const colors = [[243, 104, 47], [76, 227, 169], [102, 156, 248], [247, 208, 99]];
const base = "/api/v1/projects/" + createdProjectId;

async function animation(page: Page, width = 64) {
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
    json: { revisions: [{ id: "rev_art", status: "approved", number: 1 }] },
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
  await save.click();
  await expect(alert).toContainText("尺寸超限");
  expect(transport.requests).toBe(0);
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

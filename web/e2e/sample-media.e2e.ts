import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { decode } from "fast-png";
import { mockStudioApi } from "./studio-fixture";

const source = (path: string) => readFileSync(resolve(__dirname, "../..", path));
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const idle = source("demos/yimu-xiantian/assets/source/motion/idle.png");
const sheet = decode(idle);

// Derive the expected crop from the checked-in strip independently of the browser.
function frame(index: number) {
  const pixels = Buffer.alloc(32 * 32 * 4);
  for (let y = 0; y < 32; y++) {
    const offset = (y * sheet.width + index * 32) * 4;
    pixels.set(sheet.data.subarray(offset, offset + 128), y * 128);
  }
  return pixels;
}

async function download(page: Page, control: Locator) {
  const pending = page.waitForEvent("download");
  await control.click();
  const file = await pending;
  return readFileSync(await file.path());
}

function checkFrame(bytes: Buffer, expected: Buffer) {
  const image = decode(bytes);
  expect([image.width, image.height, image.channels, image.depth]).toEqual([32, 32, 4, 8]);
  expect(Buffer.from(image.data)).toEqual(expected);
}

async function openSamples(page: Page) {
  await mockStudioApi(page);
  await page.route("**/api/v1/projects", route => route.fulfill({ json: { projects: [] } }));
  await page.route("**/api/v1/generation/capabilities", route => route.fulfill({ json: { voxel: false } }));
  await page.route("**/api/v1/settings", route => route.fulfill({ json: {
    agent: { mode: "builtin" }, chat: null, characterReviewAvailable: false,
  } }));
  const denied: string[] = [];
  const resources: string[] = [];
  page.on("request", request => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/samples/")) resources.push(path);
  });
  await page.route("**/api/**", route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === "GET" && !/\/(media|jobs|exports|revisions)\b/.test(path)) return route.fallback();
    denied.push(request.method() + " " + path);
    return route.abort();
  });
  await page.goto("/");
  await page.getByRole("button", { name: "试改样例", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "试改样例" });
  const button = (name: string) => dialog.getByRole("button", { name, exact: true });
  const mode = async (name: string) => {
    await button(name).click();
    await expect(button(name)).toHaveAttribute("aria-pressed", "true");
  };
  await expect(button("2D 精灵")).toHaveAttribute("aria-pressed", "true");
  expect(resources).toEqual([]);
  return { dialog, button, mode, denied, resources };
}

test("待机四帧每帧播放 330 ms，暂停、隐藏和切换模式停止播放", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
  const { dialog, mode, button, denied, resources } = await openSamples(page);
  await mode("动画");
  const preview = dialog.locator(".pf-sample-animation canvas[data-frame]");
  const show = async (n: number) => {
    await expect(preview).toHaveAttribute("data-frame", String(n - 1));
    await expect(button("第 " + n + " 帧")).toHaveAttribute("aria-pressed", "true");
  };
  await show(1);
  await page.clock.pauseAt(new Date("2026-01-01T00:01:00Z"));
  await show(1);
  await button("播放").press("Enter");
  await expect(button("暂停")).toBeVisible();
  await page.clock.runFor(329);
  await show(1);
  await page.clock.runFor(1);
  await show(2);
  for (const next of [3, 4, 1]) {
    await page.clock.runFor(330);
    await show(next);
  }
  await button("暂停").press("Enter");
  await page.clock.runFor(660);
  await show(1);
  await button("上一帧").press("Enter");
  await show(4);
  await button("播放").press("Enter");
  await button("下一帧").press("Enter");
  await expect(button("播放")).toBeVisible();
  await show(1);
  await button("播放").press("Enter");
  await expect(button("暂停")).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(button("播放")).toBeVisible();
  await page.evaluate(() => {
    Reflect.deleteProperty(document, "hidden");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.clock.runFor(660);
  await show(1);
  await button("播放").press("Enter");
  await mode("2D 精灵");
  await page.clock.runFor(660);
  await mode("动画");
  await expect(button("播放")).toBeVisible();
  await page.clock.resume();
  expect(resources).toContain("/samples/idle.png");
  expect(resources.every(path => path === "/samples/idle.png")).toBe(true);
  expect(denied).toEqual([]);
});

test("复制第 3 帧改色并下载，返回保留帧号和原始序列", async ({ page, isMobile }, info) => {
  expect(digest(idle)).toBe("48460c85df09148ad25677bcd887bd9ab4d3236c60fb070c0a26c33b1a35fbc7");
  expect([sheet.width, sheet.height, sheet.channels, sheet.depth]).toEqual([128, 32, 4, 8]);
  const { dialog, mode, button, denied, resources } = await openSamples(page);
  await mode("动画");
  const third = button("第 3 帧");
  if (isMobile) await third.tap();
  else await third.press("Enter");
  await expect(third).toHaveAttribute("aria-pressed", "true");
  const original = frame(2);
  checkFrame(await download(page, button("下载当前帧 PNG")), original);
  await page.screenshot({ path: info.outputPath("sample-frame-3.png"), scale: "css", animations: "disabled" });
  await button("复制当前帧编辑").click();
  await expect(dialog.locator("canvas")).toBeFocused();
  await expect(dialog.getByRole("status")).toContainText("仅下载这一帧");
  await button("暖橙").click();
  const amber = new Uint8ClampedArray(original);
  for (let i = 0; i < amber.length; i += 4) {
    if (!amber[i + 3]) continue;
    amber[i] += 30;
    amber[i + 1] += 6;
    amber[i + 2] -= 19;
  }
  checkFrame(await download(page, button("下载 PNG")), Buffer.from(amber));
  await button("返回动画").click();
  await expect(third).toHaveAttribute("aria-pressed", "true");
  await expect(third).toBeFocused();
  await expect(button("播放")).toBeVisible();
  await expect(dialog.locator(".pf-sample-animation canvas[data-frame]")).toHaveAttribute("data-frame", "2");
  checkFrame(await download(page, button("下载当前帧 PNG")), original);
  expect(resources.filter(path => path === "/samples/idle.png")).toHaveLength(1);
  expect((await download(page, button("下载序列图 PNG"))).equals(idle)).toBe(true);
  expect(denied).toEqual([]);
});

test("320 × 568 首屏能复制和下载，取消或放弃修改后焦点回到当前操作", async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const { dialog, mode, button, denied } = await openSamples(page);
  await mode("动画");
  for (const name of ["复制当前帧编辑", "下载当前帧 PNG", "下载序列图 PNG"]) {
    await expect(button(name)).toBeInViewport({ ratio: 1 });
  }
  await button("第 3 帧").press("Enter");
  await button("复制当前帧编辑").press("Enter");
  const back = button("返回动画");
  await expect(dialog.locator("canvas")).toBeFocused();
  await expect(back).toBeInViewport({ ratio: 1 });
  await expect(button("下载 PNG")).toBeInViewport({ ratio: 1 });
  expect((await back.boundingBox())!.height).toBeGreaterThanOrEqual(40);
  await page.screenshot({ path: info.outputPath("sample-frame-copy-short.png"), scale: "css", animations: "disabled" });
  await page.keyboard.press("Space");
  await expect(button("撤销")).toBeEnabled();
  await back.press("Enter");
  const confirm = page.getByRole("alertdialog");
  await confirm.getByRole("button", { name: "继续编辑" }).press("Enter");
  await expect(back).toBeFocused();
  await expect(button("撤销")).toBeEnabled();
  await back.press("Enter");
  await confirm.getByRole("button", { name: "放弃修改" }).press("Enter");
  await expect(button("第 3 帧")).toBeFocused();
  checkFrame(await download(page, button("下载当前帧 PNG")), frame(2));
  expect(denied).toEqual([]);
});

test("拒绝帧尺寸错误的样例，重试只加载批准的序列图", async ({ page }) => {
  const { dialog, mode, button, denied } = await openSamples(page);
  await page.route("**/samples/idle.png", route => route.fulfill({
    contentType: "image/png", body: source("demos/yimu-xiantian/assets/I003.png"),
  }), { times: 1 });
  await mode("动画");
  await dialog.getByRole("alert").getByRole("button", { name: "重试" }).click();
  await expect(button("第 1 帧")).toHaveAttribute("aria-pressed", "true");
  expect((await download(page, button("下载序列图 PNG"))).equals(idle)).toBe(true);
  expect(denied).toEqual([]);
});

test("木屋从 45° 开始浏览八向图，单独下载原图和体素 ZIP", async ({ page, isMobile }, info) => {
  const { dialog, mode, button, resources, denied } = await openSamples(page);
  await mode("3D 体素");
  const preview = dialog.getByRole("group", { name: "体素预览" });
  const direction = preview.locator(".pf-voxel-nav span");
  await expect(preview).toHaveAttribute("data-mode", "atlas");
  await expect(direction).toHaveText("右前方 · 45°");
  const atlas = preview.locator("img");
  await expect.poll(() => atlas.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1024);
  for (const angle of [90, 135, 180, 225, 270, 315, 0, 45]) {
    if (isMobile) await button("下一个方向").tap();
    else await button("下一个方向").press("ArrowRight");
    await expect(direction).toContainText("· " + angle + "°");
    await expect(atlas).toHaveJSProperty("alt", await direction.innerText());
  }
  await button("上一个方向").click();
  await expect(direction).toHaveText("正面 · 0°");
  await button("重置视角").click();
  await expect(direction).toHaveText("右前方 · 45°");
  await expect(button("下载 PNG")).toHaveCount(0);
  await expect(dialog.getByRole("link", { name: "下载模型 ZIP" })).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("sample-cottage-atlas.png"), scale: "css", animations: "disabled" });
  expect(resources).toContain("/samples/cottage.png");
  expect(resources).not.toContain("/samples/cottage.glb");
  expect(resources).not.toContain("/samples/cottage.zip");
  const png = await download(page, dialog.getByRole("link", { name: "下载八向图 PNG" }));
  expect(png.equals(source("docs/media/voxel/cottage.png"))).toBe(true);
  const zip = await download(page, dialog.getByRole("link", { name: "下载模型 ZIP" }));
  expect(digest(zip)).toBe("389b7b87325d2b41b03a860e8f4c58762a2661846141ffe2284d217c27f28e66");
  expect(zip.equals(source("docs/media/voxel/cottage.zip"))).toBe(true);
  expect(denied).toEqual([]);
});

test("按需渲染真实木屋 GLB，转动、缩放和复位后释放模型", async ({ page, isMobile }, info) => {
  test.slow();
  const { dialog, mode, button, resources, denied } = await openSamples(page);
  await mode("3D 体素");
  const preview = dialog.getByRole("group", { name: "体素预览" });
  const available = await page.evaluate(() => Boolean(document.createElement("canvas").getContext("webgl2")));
  expect(resources).not.toContain("/samples/cottage.glb");
  if (isMobile) await button("3D 模型").tap();
  else await button("3D 模型").click();
  if (!available) {
    info.annotations.push({ type: "WebGL 2", description: "当前设备仅验证八向图回退，未验证立体渲染。" });
    await expect(preview.getByRole("status")).toContainText("WebGL 2");
    await expect(preview).toHaveAttribute("data-mode", "atlas");
  } else {
    await expect(preview).toHaveAttribute("data-mode", "model", { timeout: 15_000 });
    expect(resources).toContain("/samples/cottage.glb");
    const canvas = preview.locator("canvas");
    await canvas.press("Home");
    const render = async () => digest(await canvas.screenshot({ scale: "css", animations: "disabled" }));
    const initial = await render();
    await canvas.press("ArrowRight");
    const rotated = await render();
    expect(rotated).not.toBe(initial);
    await canvas.press("=");
    expect(await render()).not.toBe(rotated);
    await page.screenshot({ path: info.outputPath("sample-cottage-model.png"), scale: "css", animations: "disabled" });
    await canvas.press("Home");
    expect(await render()).toBe(initial);
    await button("八向图").click();
    await expect(preview.locator(".pf-voxel-nav span")).toHaveText("右前方 · 45°");
    await expect(canvas).toHaveCount(0);
    await button("3D 模型").click();
    await expect(preview).toHaveAttribute("data-mode", "model", { timeout: 15_000 });
    await mode("2D 精灵");
    await expect(preview).toHaveCount(0);
  }
  expect(resources).not.toContain("/samples/cottage.zip");
  expect(denied).toEqual([]);
});

test("禁用 WebGL 时不请求 GLB，八向浏览仍可用", async ({ page }, info) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype, "getContext", { value(kind: string, ...args: unknown[]) {
      return kind.startsWith("webgl") ? null : Reflect.apply(original, this, [kind, ...args]);
    } });
  });
  const { dialog, button, mode, resources, denied } = await openSamples(page);
  await mode("3D 体素");
  const preview = dialog.getByRole("group", { name: "体素预览" });
  await button("3D 模型").click();
  await expect(preview.getByRole("status")).toContainText("WebGL 2");
  await expect(preview).toHaveAttribute("data-mode", "atlas");
  await expect(preview.locator("canvas")).toHaveCount(0);
  await button("下一个方向").click();
  await expect(preview.locator(".pf-voxel-nav span")).toContainText("90°");
  await expect(dialog.getByRole("link", { name: "下载模型 ZIP" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("sample-cottage-fallback.png"), scale: "css", animations: "disabled" });
  expect(resources).not.toContain("/samples/cottage.glb");
  expect(denied).toEqual([]);
});

test("损坏的八向图和模型分别隔离，失败后保留方向和可用文件", async ({ page }) => {
  const { dialog, button, mode, denied } = await openSamples(page);
  await page.route("**/samples/cottage.png", route => route.fulfill({
    contentType: "image/png", body: source("demos/yimu-xiantian/assets/I003.png"),
  }), { times: 1 });
  await mode("3D 体素");
  const preview = dialog.getByRole("group", { name: "体素预览" });
  await expect(button("下载八向图 PNG")).toBeDisabled();
  await button("重试八向图").click();
  await expect(dialog.getByRole("link", { name: "下载八向图 PNG" })).toBeVisible();
  await button("下一个方向").click();
  await page.route("**/samples/cottage.glb", route => route.fulfill({
    contentType: "model/gltf-binary", body: Buffer.alloc(289356),
  }));
  await button("3D 模型").click();
  await expect(preview.getByRole("status")).toContainText("已切回八向图");
  await expect(preview).toHaveAttribute("data-mode", "atlas");
  await expect(preview.locator(".pf-voxel-nav span")).toContainText("90°");
  await expect(dialog.getByRole("link", { name: "下载模型 ZIP" })).toBeVisible();
  expect(denied).toEqual([]);
});

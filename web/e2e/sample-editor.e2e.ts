import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { decode } from "fast-png";
import { createdProjectId, fixtureSummary, mockStudioApi, recentProject } from "./studio-fixture";

const source = readFileSync(resolve(__dirname, "../../demos/yimu-xiantian/assets/I003.png"));
const original = Buffer.from(decode(source).data);

// Keep the oracle independent of the editor, its embedded bytes and its PNG encoder.
function tinted(red: number, green: number, blue: number) {
  const pixels = new Uint8ClampedArray(original);
  for (let i = 0; i < pixels.length; i += 4) {
    if (!pixels[i + 3]) continue;
    pixels[i] += red;
    pixels[i + 1] += green;
    pixels[i + 2] += blue;
  }
  return Buffer.from(pixels);
}
const amber = tinted(30, 6, -19);
const ice = tinted(-19, 8, 30);

async function setup(page: Page) {
  await mockStudioApi(page);
  await page.route("**/api/v1/projects", route => route.fulfill({ json: { projects: [] } }));
  await page.route("**/api/v1/generation/capabilities", route => route.fulfill({ json: { voxel: false } }));
  await page.route("**/api/v1/settings", route => route.fulfill({ json: {
    agent: { mode: "builtin" }, chat: null, characterReviewAvailable: false,
  } }));
  const writes: string[] = [];
  await page.route("**/api/**", route => {
    const request = route.request();
    if (["GET", "HEAD", "OPTIONS"].includes(request.method())) return route.fallback();
    writes.push(request.method() + " " + new URL(request.url()).pathname);
    return route.abort();
  });
  return writes;
}

async function checkCanvas(canvas: Locator, expected: Buffer) {
  await expect(canvas).toBeVisible();
  await expect.poll(async () => {
    const rgba = await canvas.evaluate((node: HTMLCanvasElement) => {
      const context = node.getContext("2d")!;
      return Array.from(context.getImageData(0, 0, node.width, node.height).data);
    });
    return Buffer.from(rgba).equals(expected);
  }, { message: "画布应显示所选的 32 × 32 RGBA 副本" }).toBe(true);
}

async function checkDownload(page: Page, button: Locator, expected: Buffer) {
  const pending = page.waitForEvent("download");
  await button.click();
  const download = await pending;
  expect(download.suggestedFilename()).toMatch(/\.png$/i);
  const image = decode(readFileSync(await download.path()));
  expect([image.width, image.height, image.channels, image.depth]).toEqual([32, 32, 4, 8]);
  expect(Buffer.from(image.data)).toEqual(expected);
}

for (const home of [true, false]) {
  test((home ? "空首页" : "空工作台") + "无需模型即可修改、撤销和下载独立副本", async ({ page, isMobile }, info) => {
    expect(createHash("sha256").update(source).digest("hex"))
      .toBe("36a35c8e03b07a7ae3718065b4585594e4031c5e25cf2364aad0af890179f3ec");
    const writes = await setup(page);
    await page.goto(home ? "/" : "/studio/projects/" + createdProjectId + "/agent");
    const prompt = page.getByRole("textbox", { name: home ? "描述你的游戏素材需求" : "创作需求" });
    const trigger = page.locator(home ? ".pf-sample-start" : ".ws-empty")
      .getByRole("button", { name: "试改样例", exact: true });
    const dialog = page.getByRole("dialog", { name: "试改样例" });
    const confirm = page.getByRole("alertdialog", { name: "放弃这次修改？" });
    const canvas = dialog.locator("canvas");
    const button = (name: string) => dialog.getByRole("button", { name, exact: true });
    const draft = "给我的冒险者画一盏灯";
    if (home) await expect(trigger).toBeInViewport({ ratio: 1 });
    await prompt.fill(draft);
    const url = page.url();
    if (isMobile) await trigger.tap();
    else await trigger.press("Enter");
    await checkCanvas(canvas, original);
    await expect.poll(() => dialog.evaluate(el => el.contains(document.activeElement))).toBe(true);
    await expect(button("撤销")).toBeDisabled();
    if (isMobile) await button("暖橙").tap();
    else await button("暖橙").press("Enter");
    await checkCanvas(canvas, amber);
    await button("暖橙").focus();
    await page.keyboard.press("Escape");
    await confirm.getByRole("button", { name: "继续编辑" }).click();
    await checkCanvas(canvas, amber);
    await expect(button("暖橙")).toBeFocused();
    await button("关闭").press("Control+z");
    await checkCanvas(canvas, original);
    await button("重做").click();
    await checkCanvas(canvas, amber);
    await button("撤销").click();
    await button("冰蓝").click();
    await expect(button("重做")).toBeDisabled();
    await checkCanvas(canvas, ice);
    await checkDownload(page, button("下载 PNG"), ice);
    await button("关闭").click();
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();

    await trigger.click();
    await checkCanvas(canvas, original);
    await expect(button("撤销")).toBeDisabled();
    if (home) {
      await page.screenshot({ path: info.outputPath("sample-dark-zh.png"), scale: "css", animations: "disabled" });
      const position = await canvas.evaluate(el => ({ x: el.clientWidth / 64, y: el.clientHeight / 64 }));
      await button("薄荷绿").click();
      if (isMobile) await canvas.tap({ position });
      else {
        const rect = (await canvas.boundingBox())!;
        await page.mouse.move(rect.x + position.x, rect.y + position.y);
        await page.mouse.down();
        await expect(button("下载 PNG")).toBeDisabled();
        await expect(button("冰蓝")).toBeDisabled();
        await page.mouse.up();
      }
      const painted = Buffer.from(original);
      painted.set([0x58, 0xef, 0xd0, 255], 0);
      await checkCanvas(canvas, painted);
    } else {
      await button("橡皮擦").click();
      await canvas.press("ArrowDown");
      await canvas.press("ArrowRight");
      await canvas.press("Space");
      const erased = Buffer.from(original);
      erased.set([0, 0, 0, 0], (16 * 32 + 16) * 4);
      await checkCanvas(canvas, erased);
    }
    await button("恢复原图").click();
    await checkCanvas(canvas, original);
    await checkDownload(page, button("下载 PNG"), original);
    await button("冰蓝").click();
    await button("关闭").click();
    await confirm.getByRole("button", { name: "放弃修改" }).click();
    await expect(confirm).toBeHidden();
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(prompt).toHaveValue(draft);
    await expect(page).toHaveURL(url);
    expect(writes).toEqual([]);
  });
}

test("320 px 英文浅色下仍可操作样例并用键盘返回", async ({ page }, info) => {
  const writes = await setup(page);
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "切换到浅色" }).click();
  await expect(page.locator(".pf-shell")).toHaveAttribute("data-theme", "light");
  await page.locator(".pf-language-select").selectOption("en");
  const start = page.locator(".pf-sample-start");
  const trigger = start.getByRole("button", { name: "Try a sample", exact: true });
  const hint = start.locator(":scope > span");
  await expect(hint).toContainText("no setup");
  await expect(start).toBeInViewport({ ratio: 1 });
  expect(await start.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  const buttonBox = (await trigger.boundingBox())!;
  const hintBox = (await hint.boundingBox())!;
  expect(buttonBox.height).toBeGreaterThanOrEqual(44);
  expect(buttonBox.x + buttonBox.width).toBeLessThan(hintBox.x);
  expect(Math.abs(buttonBox.y + buttonBox.height / 2 - hintBox.y - hintBox.height / 2)).toBeLessThanOrEqual(1);
  await trigger.focus();
  await expect(trigger).toBeFocused();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Try a sample" });
  await checkCanvas(dialog.locator("canvas"), original);
  for (const name of ["Amber", "Ice blue", "Undo", "Redo", "Reset", "Download PNG", "Close"]) {
    const button = dialog.getByRole("button", { name, exact: true });
    await expect(button).toBeVisible();
    expect(await button.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
  expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await dialog.getByRole("button", { name: "Amber", exact: true }).press("Enter");
  await checkCanvas(dialog.locator("canvas"), amber);
  await page.screenshot({ path: info.outputPath("sample-light-en-320.png"), scale: "css", animations: "disabled" });
  await page.keyboard.press("Escape");
  await page.getByRole("alertdialog").getByRole("button", { name: "Keep editing" }).click();
  await checkDownload(page, dialog.getByRole("button", { name: "Download PNG" }), amber);
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  expect(writes).toEqual([]);
});

test("切换样例也先确认未下载的像素修改，取消保留原笔画", async ({page}) => {
  const writes = await setup(page);
  await page.goto("/");
  await page.locator(".pf-sample-entry").click();
  const dialog = page.getByRole("dialog", { name: "试改样例" });
  await dialog.getByRole("button", { name: "暖橙" }).click();
  const tab = dialog.getByRole("button", { name: "动画", exact: true });
  await tab.click();
  const confirm = page.getByRole("alertdialog");
  await confirm.getByRole("button", { name: "继续编辑" }).click();
  await checkCanvas(dialog.locator("canvas"), amber);
  await tab.click();
  await confirm.getByRole("button", { name: "放弃修改" }).click();
  await expect(tab).toHaveAttribute("aria-pressed", "true");
  await dialog.getByRole("button", { name: "2D 精灵" }).click();
  await checkCanvas(dialog.locator("canvas"), original);
  expect(writes).toEqual([]);
});

test("样例解码失败可以重试，快速关闭重开不复用画面", async ({ page }) => {
  const writes = await setup(page);
  await page.goto("/");
  await page.evaluate(data => {
    const decode = window.atob.bind(window);
    window.atob = text => {
      if (text !== data) return decode(text);
      window.atob = decode;
      throw new Error("test sample decode failure");
    };
  }, source.toString("base64"));
  const open = page.getByRole("button", { name: "试改样例", exact: true });
  const dialog = page.getByRole("dialog", { name: "试改样例" });
  await open.click();
  await expect(dialog.getByRole("alert")).toContainText("样例文件无法打开");
  await expect(dialog.getByRole("button", { name: "下载 PNG" })).toHaveCount(0);
  await dialog.getByRole("button", {name: "重试"}).click();
  await checkCanvas(dialog.locator("canvas"), original);
  await page.keyboard.press("Escape");
  await open.click();
  await page.keyboard.press("Escape");
  await open.click();
  await checkCanvas(dialog.locator("canvas"), original);
  expect(writes).toEqual([]);
});

test("另一窗口发起生成替换空状态时，未下载的样例副本仍可操作", async ({ page }) => {
  const writes = await setup(page);
  let running = false;
  await page.route("**/generation/workspace-activity**", async route => {
    const state = fixtureSummary({ ...recentProject, id: createdProjectId }, { running });
    await route.fulfill({ contentType: "text/event-stream", body: "retry: 250\ndata: " + JSON.stringify(state) + "\n\n" });
  });
  await page.goto("/studio/projects/" + createdProjectId + "/agent");
  await page.locator(".pf-sample-entry").click();
  const dialog = page.getByRole("dialog", { name: "试改样例" });
  await dialog.getByRole("button", { name: "冰蓝" }).click();
  running = true;
  await expect(page.locator(".ws-empty")).toHaveCount(0);
  await checkCanvas(dialog.locator("canvas"), ice);
  await checkDownload(page, dialog.getByRole("button", { name: "下载 PNG" }), ice);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.locator(".ws-bar button:focus")).toHaveCount(1);
  expect(writes).toEqual([]);
});

test("首页自由创作 · 透明画布、分尺寸草稿与无模型导出",async({page,isMobile},info)=>{
  const writes=await setup(page);
  await page.goto("/");
  const trigger=page.getByRole("button",{name:"自由创作",exact:true});
  await expect(trigger).toBeEnabled();
  await expect(trigger).toBeInViewport();
  await page.screenshot({path:info.outputPath("free-home.png"),scale:"css",animations:"disabled"});
  await trigger.click();
  const dialog=page.getByRole("dialog",{name:"自由创作"});
  const surface=dialog.locator("canvas");
  const size=dialog.getByLabel("画布尺寸");
  const click=(name:string)=>dialog.getByRole("button",{name,exact:true}).click();
  await expect(surface).toHaveAttribute("width","32");
  await expect(dialog.getByRole("button",{name:"保存候选"})).toHaveCount(0);
  await expect(dialog.getByRole("button",{name:"保存工程"})).toHaveCount(0);
  await checkCanvas(surface,Buffer.alloc(32*32*4));
  await surface.click({position:{x:3,y:3}});
  const output=page.waitForEvent("download");
  await dialog.getByRole("link",{name:"下载副本"}).click();
  const downloaded=decode(readFileSync(await (await output).path()));
  expect(downloaded.width).toBe(32);
  expect(downloaded.data[3]).toBe(255);
  await size.selectOption("16");
  await checkCanvas(surface,Buffer.alloc(16*16*4));
  await size.selectOption("32");
  await checkCanvas(surface,Buffer.from(downloaded.data));
  if(isMobile)await click("图层");
  await click("新建图层");
  if(isMobile)await click("收起图层");
  await click("复制帧");
  await page.screenshot({path:info.outputPath("free-editor.png"),scale:"css"});
  await click("关闭");await click("保留本机草稿");
  await expect(trigger).toBeFocused();
  await page.reload();await trigger.click();await click("恢复");
  await expect(dialog.getByRole("button",{name:"第 2 帧"})).toBeVisible();
  await click("关闭");await click("放弃更改");
  await expect(dialog).toHaveCount(0);
  expect(writes).toEqual([]);
});

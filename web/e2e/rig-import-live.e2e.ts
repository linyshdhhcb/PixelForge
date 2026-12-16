import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const sourceFile = process.env.PIXELFORGE_RIG_PROOF;

test("Khronos Fox 通过真实 API 和 Worker 导入、播放并下载", async ({ page, request, isMobile }, info) => {
  test.skip(!sourceFile, "Requires the locally downloaded Khronos Fox.glb and a running API and Worker.");
  test.setTimeout(90_000);
  const proofDir = path.join(path.dirname(sourceFile!), info.project.name);
  await mkdir(proofDir, { recursive: true });
  const create = await request.post("/api/v1/projects", { data: { name: `Fox 骨骼模型验收 · ${info.project.name}` } });
  expect(create.status()).toBe(201);
  const { project } = await create.json();
  await page.goto(`/library?project=${project.id}`);
  await page.getByRole("link", { name: "导入骨骼模型" }).click();
  await page.getByLabel("模型文件").setInputFiles(sourceFile!);
  await page.getByLabel("素材许可").selectOption("CC-BY-4.0");
  await page.getByLabel("作者或出处（选填）").fill(
    "Fox, Khronos glTF Sample Assets. PixelMannen (CC0); rig and animation: tomkranis; glTF conversion: AsoboStudio and scurest (CC-BY-4.0).",
  );
  await page.getByRole("button", { name: "导入模型" }).click();
  await expect(page.getByLabel("原始动画").locator("option")).toHaveText([/^Survey/, /^Walk/, /^Run/]);
  const animation = isMobile ? 2 : 1;
  const name = isMobile ? "Run" : "Walk";
  await page.getByLabel("原始动画").selectOption(String(animation));
  await page.getByRole("button", { name: "生成像素动画" }).click();
  await expect(page.getByRole("heading", { name: `Fox · ${name} · E` })).toBeVisible({ timeout: 30_000 });
  const preview = page.getByRole("region", { name: "动画预览与下载" });
  const loaded = preview.locator(".pixel-crop img");
  await expect.poll(() => loaded.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  await page.getByRole("button", { name: "播放动画", exact: true }).click();
  await expect.poll(() => preview.locator("[data-frame]").getAttribute("data-frame")).not.toBe("f1");
  await page.getByRole("button", { name: "暂停动画", exact: true }).click();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: path.join(proofDir, "preview.png"), fullPage: true });
  if (isMobile) {
    await preview.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(proofDir, "preview-viewport.png") });
  }

  async function download(label: "png" | "json" | "gif") {
    const trigger = label === "json" ? preview.getByRole("link", { name: "下载动画 JSON" }) :
      preview.getByRole("button", { name: label === "gif" ? "下载 GIF 动画" : "下载精灵图集" });
    const event = page.waitForEvent("download");
    await trigger.click();
    const file = await event;
    const filename = file.suggestedFilename();
    expect(filename).toMatch(new RegExp(`\\.${label}$`));
    await file.saveAs(path.join(proofDir, filename));
    return { filename, bytes: await readFile(path.join(proofDir, filename)) };
  }

  const gif = await download("gif");
  const gifInfo = await sharp(gif.bytes, { animated: true }).metadata();
  await preview.locator(".pf-studio-formats select").selectOption("png");
  const png = await download("png");
  const json = await download("json");
  const delivery = JSON.parse(json.bytes.toString("utf-8"));
  expect(delivery).toMatchObject({ imageFile: png.filename, sourceAnimation: { name }, skinnedJoints: 24 });
  const frames: { rect: [number, number, number, number] }[] = delivery.preview.frames;
  expect(frames).toHaveLength(isMobile ? 14 : 8);
  expect(gifInfo.pages).toEqual(frames.length);
  expect(gifInfo.width).toEqual(frames[0]!.rect[2]);
  expect(gifInfo.pageHeight).toEqual(frames[0]!.rect[3]);
  const frameHashes = await Promise.all(frames.map(async ({ rect: [left, top, width, height] }) =>
    createHash("sha256").update(await sharp(png.bytes).extract({ left, top, width, height }).raw().toBuffer()).digest("hex")));
  expect(new Set(frameHashes).size).toBeGreaterThan(3);
  const pageUrl = new URL(page.url());
  const jobId = pageUrl.searchParams.get("job");
  const run = await (await request.get(`/api/v1/projects/${project.id}/jobs/${jobId}`)).json();
  expect(run.job.state).toBe("succeeded");
  const sha256 = createHash("sha256").update(png.bytes).digest("hex");
  expect(sha256).toBe(run.job.result.output.sha256);
  await page.getByRole("link", { name: "查看资产修订" }).click();
  await expect(page.getByRole("heading", { name: `Fox · ${name} · E` })).toBeVisible();
  const rig = page.locator("#asset-detail").getByRole("link", { name: /Fox · Rig/ });
  await expect(rig).toBeVisible();
  const rigUrl = new URL((await rig.getAttribute("href"))!, page.url());
  expect(rigUrl.searchParams.get("revision")).toMatch(/^rev_/);
  await rig.click();
  await expect(page).toHaveURL(rigUrl.href);
  await expect(page.getByRole("heading", { name: "Fox · Rig", exact: true })).toBeVisible();
  await writeFile(path.join(proofDir, "evidence.json"), JSON.stringify({
    testProject: info.project.name, source: delivery.source, clip: name, atlas: png.filename, gif: gif.filename, animationData: json.filename,
    frameCount: frames.length, distinctFrames: new Set(frameHashes).size, sha256, jobId,
    result: run.job.result, previewUrl: `${pageUrl.pathname}${pageUrl.search}`,
  }, null, 2));
});

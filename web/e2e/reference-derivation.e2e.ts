import { expect, test, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { decode, encode } from "fast-png";
import { createdProjectId, fixtureSummary, mockStudioApi, plan, recentProject } from "./studio-fixture";
import type { ReferencePose, ReferenceResult } from "../../src/contracts/reference-derivation";

// Local, known sprites for browser controls only. No production or model endpoint is used.
const source = decode(readFileSync("public/samples/idle.png"));
function sheet(width: number) {
  const data = new Uint8Array(width * 64 * 4);
  for (let y = 0; y < 64; y++) for (let x = 0; x < width; x++) {
    const i = ((y >> 1) * source.width + (x >> 1)) * 4;
    data.set(source.data.subarray(i, i + 4), (y * width + x) * 4);
  }
  return Buffer.from(encode({ width, height: 64, channels: 4, data }));
}
const hero = sheet(64), clip = sheet(256);
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const pose: ReferencePose = { direction: "S", handedness: "left", headHeight: 14, feature: "左肩披风" };
const projectId = createdProjectId;
const base = "/api/v1/projects/" + projectId;

async function fixture(page: Page, isMobile: boolean, denied = false) {
  await mockStudioApi(page);
  const variants = ["hero", "other"].map((id, index) => {
    const title = index === 0 ? "山间道士" : "备用角色";
    const slot = plan.slots[0]!;
    return {
      id, planId: "plan_hero", status: "passed" as const, runId: "job", automatic: false, error: null,
      originalRevisionId: "rev_" + id, hasCandidate: false,
      slot: { ...slot, id, spec: { ...slot.spec, size: 64, name: title } },
      artifact: { assetId: id, revisionId: "rev_" + id, title, fileId: id, sha256: sha(hero), bytes: hero.length, width: 64, height: 64 },
    };
  });
  const summary = fixtureSummary({ ...recentProject, id: projectId }, {
    variants, totals: { planned: 2, generated: 2, passed: 2, pending: 0, failed: 0 },
  });
  const results: ReferenceResult[] = [];
  const actions: string[] = [];
  const unexpected: string[] = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (request.method() === "POST" && url.pathname.startsWith("/api/") &&
      !/\/reference-(preview|derivation)$/.test(url.pathname)) unexpected.push(url.pathname);
  });
  await page.route("**" + base + "/generation/workspace-summary**", route => route.fulfill({ json: summary }));
  await page.route("**" + base + "/generation/workspace-activity**", route => route.fulfill({
    contentType: "text/event-stream", body: "retry: 5000\ndata: " + JSON.stringify(summary) + "\n\n",
  }));
  await page.route("**" + base + "/assets/*/revisions", route => route.fulfill({
    json: { revisions: [{ id: "rev_hero", status: "approved", number: 7 }] },
  }));
  await page.route("**" + base + "/media/*", route => route.fulfill({
    body: route.request().url().includes("/media/idle") ? clip : hero, contentType: "image/png",
  }));
  await page.route("**" + base + "/assets/*/reference-preview", route => {
    const assetId = route.request().url().split("/").at(-2)!;
    expect(route.request().postDataJSON()).toEqual({ revisionId: "rev_" + assetId });
    if (denied && assetId === "other") return route.fulfill({ status: 403, json: { code: "forbidden" } });
    const entry = [...variants.map(v => v.artifact), ...results].find(v => v.assetId === assetId)!;
    return route.fulfill({ json: {
      ...entry, projectId, number: assetId === "design" ? 1 : 7, width: 64, height: 64,
      origin: assetId === "design" ? "local_process" : "generation", styleRevisionId: null,
      colors: ["#544665", "#ffe37f", "#8e5342", "#78a0cd"], bounds: [6, 4, 52, 56],
    } });
  });
  await page.route("**" + base + "/assets/*/reference-derivation", route => {
    const parent = route.request().url().split("/").at(-2)!;
    const input = route.request().postDataJSON();
    const request = { revisionId: "rev_" + parent, sha256: sha(hero) };
    const mode = parent === "design" ? "idle" : "design";
    if (input.action === "inspect") {
      expect(input).toEqual({ ...request, action: "inspect" });
      return route.fulfill({ json: { pose: parent === "design" ? pose : null, results: results.filter(row => row.mode === mode) } });
    }
    actions.push(input.action);
    if (input.action === "adopt" || input.action === "discard") {
      const row = results.find(row => row.revisionId === input.resultId)!;
      expect(input).toEqual({ ...request, action: input.action, resultId: row.revisionId });
      row.status = input.action === "adopt" ? "approved" : "rejected";
      return route.fulfill({ json: row });
    }
    expect(input).toEqual({ ...request, action: mode, consent: "local-only", requestId: expect.stringMatching(/^[a-f0-9-]{36}$/),
      ...(mode === "design" ? { pose } : {}) });
    const id = mode === "design" ? "design" : "idle" + results.length;
    const row: ReferenceResult = {
      mode, status: "candidate", pose, projectId, assetId: id, revisionId: "rev_" + id, fileId: id,
      number: 1, title: mode === "design" ? "山间道士 · S" : "山间道士 · Idle",
      sha256: sha(mode === "design" ? hero : clip), durations: mode === "design" ? [] : [330, 250, 380, 250],
    };
    results.unshift(row);
    return route.fulfill({ json: row });
  });
  await page.goto("/studio/projects/" + projectId + "/agent?slotId=hero");
  const root = page.locator(".pf-studio-lab");
  if (isMobile) await root.getByRole("button", { name: "详情", exact: true }).tap();
  const trigger = root.getByRole("button", { name: "制作待机动画" });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "制作待机动画" });
  const button = (name: string) => dialog.getByRole("button", { name, exact: true });
  await expect(dialog).toContainText("山间道士 · V7");
  return { trigger, dialog, button, actions, unexpected };
}

test("R01 选择、放大、拒绝、移除与锁定只核对本地参考", async ({ page, isMobile }, info) => {
  const { dialog, button, trigger, actions, unexpected } = await fixture(page, isMobile, true);
  await button("放大").click();
  await expect(button("缩小")).toHaveAttribute("aria-pressed", "true");
  await button("缩小").click();
  const picker = dialog.getByLabel("更换参考图");
  await picker.selectOption("rev_other");
  await expect(dialog.getByRole("alert")).toContainText("使用权限");
  await expect(button("锁定参考图")).toHaveCount(0);
  await button("移除").click();
  await expect(dialog.getByRole("status")).toContainText("已移除");
  await picker.selectOption("rev_hero");
  await button("锁定参考图").click();
  await expect(button("创建设计候选")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(button("创建设计候选")).toBeDisabled();
  await page.screenshot({ path: info.outputPath("reference-design.png"), scale: "css" });
  expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  await button("关闭").click();
  if (isMobile) await page.keyboard.press("Escape");
  await page.locator(".pf-theme").click();
  await page.locator(".pf-language-select").selectOption("en");
  if (isMobile) await page.locator(".pf-studio-lab").getByRole("button", { name: "Details", exact: true }).tap();
  await page.getByRole("button", { name: "Make idle animation" }).click();
  const translated = page.getByRole("dialog", { name: "Make idle animation" });
  await expect(translated.getByRole("img", { name: "山间道士" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("reference-en-light.png"), scale: "css" });
  expect(await translated.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  expect(actions).toEqual([]);
  expect(unexpected).toEqual([]);
});

test("R01 角色设计、采用与待机分别确认，放弃后重做不覆盖来源", async ({ page, isMobile }, info) => {
  const { dialog, button, trigger, actions, unexpected } = await fixture(page, isMobile);
  await button("锁定参考图").click();
  await dialog.getByLabel("角色朝向").selectOption("S");
  await dialog.getByLabel("惯用手").selectOption("left");
  const guide = dialog.getByRole("slider", { name: "下巴位置" });
  const height = dialog.getByLabel(/头部高度/);
  await expect(height).toHaveValue("24");
  await guide.scrollIntoViewIfNeeded();
  const box = (await guide.boundingBox())!;
  await guide.click({ position: { x: box.width / 2, y: box.height * 18 / 64 } });
  await expect(height).toHaveValue("14");
  const mark = dialog.getByLabel("标志物");
  await mark.fill("披风");
  const consent = dialog.getByRole("checkbox");
  await consent.check();
  await guide.press("ArrowDown");
  await expect(height).toHaveValue("15");
  await expect(consent).not.toBeChecked();
  await guide.press("ArrowUp");
  await consent.check();
  await mark.fill(pose.feature);
  await expect(consent).not.toBeChecked();
  await consent.check();
  await button("创建设计候选").evaluate((b: HTMLButtonElement) => { b.click(); b.click(); });
  await expect(button("采用设计")).toBeEnabled();
  expect(actions).toEqual(["design"]);
  await button("采用设计").click();
  await expect(button("制作待机候选")).toBeDisabled();
  await expect(consent).not.toBeChecked();
  expect(actions).toEqual(["design", "adopt"]);
  await consent.check();
  await button("制作待机候选").click();
  await dialog.getByLabel("定格帧").selectOption("2");
  await expect(dialog.locator('canvas[data-frame="2"]')).toHaveCount(1);
  await expect(dialog).toContainText("1210 ms");
  if (isMobile) {
    await button("采用待机").scrollIntoViewIfNeeded();
    await expect(button("采用待机")).toBeInViewport();
  } else {
    const tops = await dialog.locator("canvas").evaluateAll(nodes => nodes.map(el => el.getBoundingClientRect().y));
    expect(tops).toEqual([tops[0], tops[0]]);
  }
  await page.screenshot({ path: info.outputPath("reference-idle.png"), scale: "css" });
  await button("播放").click();
  await button("暂停").click();
  await button("放弃候选").click();
  await expect(button("制作待机候选")).toBeDisabled();
  await consent.check();
  await button("制作待机候选").click();
  await expect(button("下载 GIF")).toHaveCount(0);
  await button("采用待机").click();
  await expect(dialog.getByRole("status")).toContainText("待机已采用");
  const delivered = base + "/media/idle2/download";
  await page.route(url => url.pathname === delivered, route =>
    new URL(route.request().url()).searchParams.get("format") === "gif"
      ? route.fulfill({ status: 403, json: { code: "forbidden" } })
      : route.fulfill({ body: clip, contentType: "image/png" }));
  await button("下载 GIF").click();
  await expect(dialog.getByRole("alert")).toContainText("没有下载权限");
  const [download] = await Promise.all([page.waitForEvent("download"), button("下载 PNG 序列图").click()]);
  expect(download.suggestedFilename()).toBe("rev_idle2-atlas.png");
  expect(readFileSync(await download.path())).toEqual(clip);
  await button("关闭").click();
  await trigger.click();
  await expect(dialog.getByRole("status")).toContainText("待机已采用");
  expect(actions).toEqual(["design", "adopt", "idle", "discard", "idle", "adopt"]);
  expect(unexpected).toEqual([]);
});

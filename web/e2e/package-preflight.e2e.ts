import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";
import { createdProjectId, fixtureSummary, mockStudioApi, plan, recentProject } from "./studio-fixture";

const root = "/studio/projects/" + createdProjectId + "/delivery";
const ids = ["rev_amber", "rev_ice"];
async function setup(page: Page) {
  await mockStudioApi(page);
  const slot = plan.slots[0]!;
  const variants = ids.map((id, i) => ({
    id: "slot_" + i, planId: "apn_items", status: "passed" as const, originalRevisionId: id,
    slot: { ...slot, id: "slot_" + i, spec: { ...slot.spec, name: i ? "冰蓝水壶" : "灵水壶" } },
    hasCandidate: false, automatic: false, error: null, runId: null,
    artifact: {
      assetId: "asset_" + i, revisionId: id, fileId: "file_" + i,
      sha256: "a".repeat(64), bytes: 512, width: 32, height: 32, title: i ? "冰蓝水壶" : "灵水壶",
    },
  }));
  const summary = fixtureSummary({ ...recentProject, id: createdProjectId }, {
    variants, totals: { planned: 2, generated: 2, passed: 2, failed: 0, pending: 0 },
  });
  await page.route("**/generation/workspace-summary**", r => r.fulfill({ json: summary }));
  await page.route("**/generation/workspace-activity**", r => r.fulfill({
    contentType: "text/event-stream", body: "retry: 3000\ndata: " + JSON.stringify(summary) + "\n\n",
  }));
  await page.route("**/media/file_*", route => route.fulfill({
    body: readFileSync("../demos/yimu-xiantian/assets/I003.png"), contentType: "image/png",
  }));
  await page.goto(root);
}

test("D01 预检不写入，切换目标时丢弃旧响应，错误清单不能触发快速打包", async ({ page }) => {
  await setup(page);
  const writes: string[] = [];
  let release!: () => void;
  const hold = new Promise<void>(ok => { release = ok; });
  let count = 0;
  await page.route("**/exports/preview", async route => {
    const visit = ++count;
    if (visit === 1) await hold;
    const revisionIds = visit === 2 ? ids.slice(0, 1) : ids;
    await route.fulfill({ json: {
      revisionIds, digest: "d".repeat(64), problems: [],
      partitions: [{ revisionIds, dependencies: ["dep"], contentBytes: 512, files: [
        { path: "items/" + "long-file-".repeat(14) + ".png", bytes: 512 },
      ], manifest: { projectId: createdProjectId, profile: "portable-v1", entries: [{ revisionId: "dep", name: "手柄" }] } }],
    } }).catch(() => {});
  });
  page.on("request", r => { if (r.method() === "POST" && !r.url().endsWith("/exports/preview")) writes.push(r.url()); });
  const portable = page.getByRole("button", { name: "通用素材包" });
  const assets = page.getByRole("button", { name: "Godot 角色与物件" });
  const quick = page.getByRole("button", { name: "预检并打包 ZIP" });
  const preview = page.getByRole("button", { name: "预检交付包" });
  await quick.click();
  await expect.poll(() => count).toBe(1);
  await assets.click();
  await expect(assets).toHaveAttribute("aria-pressed", "true");
  release();
  await portable.click();
  await expect(quick).toBeEnabled();
  await expect(page.locator("#package-manifest")).toHaveCount(0);
  await quick.click();
  await expect(page.getByText(/版本已变化/)).toBeVisible();
  await preview.click();
  const manifest = page.locator("#package-manifest");
  await expect(manifest).toContainText("long-file-");
  await manifest.getByText(/查看运行依赖/).click();
  await expect(manifest).toContainText("手柄");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.getByRole("button", { name: "清空选择" }).click();
  await expect(manifest).toHaveCount(0);
  await expect(quick).toBeDisabled();
  expect(writes).toEqual([]);
});

test("D01 Godot 角色与物件逐项纠正混选，只提交本次已核验版本", async ({ page }, info) => {
  await setup(page);
  const calls: unknown[] = [], confirmed: unknown[] = [];
  await page.route("**/exports/godot-preview", async route => {
    const data = route.request().postDataJSON();
    calls.push(data);
    await route.fulfill({ json: {
      revisionIds: data.revisionIds, files: 2, dependencies: ["rev_dep"], bytes: 3584,
      problems: data.revisionIds.length === 2 ? [{ revisionId: ids[1], code: "unsupported_asset" }] : [],
    } });
  });
  await page.route("**/exports", route => {
    if (route.request().method() !== "POST") return route.fallback();
    confirmed.push([route.request().postDataJSON(), route.request().headers()["x-pixelforge-selection"]]);
    return route.fulfill({ status: 409, json: { code: "revision_conflict" } });
  });
  await page.getByRole("button", { name: "Godot 角色与物件" }).click();
  const preview = page.getByRole("button", { name: "预检 Godot 资源" });
  const build = page.getByRole("button", { name: "生成 Godot 资源包" });
  await preview.press("Enter");
  const problem = page.locator("#delivery-output [role=alert]");
  await expect(problem).toContainText("冰蓝水壶");
  await expect(build).toHaveCount(0);
  await problem.getByRole("button", { name: /取消勾选/ }).click();
  await expect(problem).toHaveCount(0);
  await preview.click();
  await expect(build).toBeEnabled();
  expect(calls).toEqual([ids, ids.slice(0, 1)].map(revisionIds => ({ profile: "godot-v1", revisionIds })));
  expect(confirmed).toHaveLength(0);
  await expect(page.locator("#delivery-output")).toContainText("3,584 B");
  await page.screenshot({ path: info.outputPath("d01-assets.png"), fullPage: true, scale: "css" });
  await build.click();
  await expect(page.getByText(/版本已变化/)).toBeVisible();
  await expect(build).toHaveCount(0);
  expect(confirmed).toEqual([[{ profile: "godot-v1", revisionIds: ids.slice(0, 1) }, "active"]]);
});

test("交付范围变化立即关闭旧包，历史记录仍可单独下载", async ({ page }, info) => {
  await setup(page);
  const bytes = readFileSync("../starter/godot.zip");
  const archive = {
    id: "exp_pair", profile: "portable-v1", state: "ready", fileName: "pair.zip",
    revisionIds: ids, createdAt: "2026-12-20T00:00:00Z", bytes: bytes.length,
    zipSha256: createHash("sha256").update(bytes).digest("hex"),
  };
  const builds: string[][] = [];
  let downloads = 0;
  await page.route("**/exports", r => r.fulfill({ json: { exports: [archive] } }));
  await page.route("**/exports/preview", r => {
    const { revisionIds } = r.request().postDataJSON() as { revisionIds: string[] };
    return r.fulfill({ json: { revisionIds, digest: "d".repeat(64), problems: [], partitions: [{
      revisionIds, dependencies: [], contentBytes: 512, files: revisionIds.map(id => ({ path: id + ".png", bytes: 256 })),
      manifest: { projectId: createdProjectId, profile: "portable-v1", entries: [] },
    }] } });
  });
  await page.route("**/exports/confirm", r => {
    builds.push(r.request().postDataJSON().revisionIds);
    return r.fulfill({ json: { export: archive } });
  });
  await page.route("**/exports/exp_pair", r => r.fulfill({ json: { export: archive } }));
  await page.route("**/exports/exp_pair/download", r => {
    downloads++;
    return r.fulfill({ body: bytes, contentType: "application/zip" });
  });

  const status = page.locator("#package-status");
  const download = status.getByRole("button", { name: "下载 ZIP" });
  const output = page.locator("#delivery-output");
  const history = page.getByRole("link", { name: /portable-v1.*2 个修订/ });
  const closed = async () => {
    await expect(status).toHaveCount(0);
    await expect(output.getByRole("link", { name: "查看资源包状态" })).toHaveCount(0);
    await expect(page).not.toHaveURL(/exportId=|exportView=/);
    await expect(history).toBeVisible();
  };
  await page.getByRole("button", { name: /冰蓝水壶.*关闭状态/ }).click();
  await page.getByRole("button", { name: "预检并打包 ZIP" }).press("Enter");
  await expect(download).toBeEnabled();
  await expect(output).toContainText("冰蓝水壶");
  await page.locator(".pw-delivery-scope summary").click();
  const ice = page.locator('input[name="revision"]').nth(1);
  await ice.press("Space");
  await closed();
  await expect(ice).toBeFocused();
  await expect(output).not.toContainText("冰蓝水壶");
  await expect(output).toContainText("灵水壶");
  await page.getByRole("button", { name: "预检交付包" }).click();
  await expect(page.locator("#package-manifest")).toContainText("rev_amber.png");
  await expect(page.locator("#package-manifest")).not.toContainText("rev_ice.png");
  await closed();
  expect(downloads).toBe(0);
  await history.press("Enter");
  await expect(status.getByRole("heading")).toContainText("交付历史");
  await expect(status).toContainText("2 个修订");
  await expect(output.getByRole("link", { name: "查看资源包状态" })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.screenshot({ path: info.outputPath("delivery-history.png"), fullPage: true, scale: "css" });
  const [file] = await Promise.all([page.waitForEvent("download"), download.click()]);
  expect(file.suggestedFilename()).toBe("pair.zip");
  expect(await file.failure()).toBeNull();
  await page.getByRole("button", { name: "全选可交付项" }).click();
  await closed();
  await history.click();
  await expect(download).toBeEnabled();
  await page.getByRole("button", { name: "清空选择" }).click();
  await closed();
  await expect(output.getByText("单素材下载")).toHaveCount(0);
  expect(builds).toEqual([ids]);
  expect(downloads).toBe(1);
});

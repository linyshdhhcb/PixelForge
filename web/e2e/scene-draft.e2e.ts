import { expect, test, type Page } from "@playwright/test";
import { encode } from "fast-png";
import { createdProjectId, fixtureSummary, mockStudioApi, plan, recentProject } from "./studio-fixture";

const storage = "pf:scene:1:" + createdProjectId;
const backup = "pf:scene:pending:1:" + createdProjectId;
const board = (page: Page) => page.locator(".pf-board");
const art = (page: Page) => board(page).locator("[data-layer]");
const banner = (page: Page) => board(page).getByRole("alert");
const button = (page: Page, name: string) => board(page).getByRole("button", { name, exact: true });
const shared = (page: Page) => page.evaluate(key => localStorage.getItem(key), storage);

async function open(page: Page) {
  await page.getByRole("button", { name: "无限画布", exact: true }).click();
  await art(page).first().locator("canvas").waitFor();
}

async function setup(page: Page) {
  await mockStudioApi(page);
  const png = Buffer.from(encode({ width: 16, height: 16, channels: 3, data: new Uint8Array(768).fill(150) }));
  const summary = fixtureSummary({ ...recentProject, id: createdProjectId }, {
    variants: [{
      id: "item_1", planId: "plan_canvas", slot: plan.slots[0]!, status: "passed", runId: null,
      artifact: { assetId: "asset_1", revisionId: "rev_1", fileId: "file_1", sha256: "a".repeat(64),
        bytes: png.length, width: 16, height: 16, title: "宝箱" },
      originalRevisionId: "rev_1", hasCandidate: false, automatic: false, error: null,
    }],
    totals: { planned: 1, generated: 1, passed: 1, pending: 0, failed: 0 },
  });
  await page.route("**/generation/workspace-summary**", r => r.fulfill({ json: summary }));
  await page.route("**/generation/workspace-activity**", r => r.fulfill({
    contentType: "text/event-stream", body: "retry: 5000\ndata: " + JSON.stringify(summary) + "\n\n",
  }));
  await page.route("**/media/file_1", r => r.fulfill({ contentType: "image/png", body: png }));
  await page.goto("/studio/projects/" + createdProjectId + "/agent?slotId=item_1");
  await open(page);
  await art(page).first().click();
}

test("双标签画布保留各自版本，刷新后可明确覆盖或载入，旧撤销记录不会误写", async ({ page, context, isMobile }, info) => {
  const other = await context.newPage();
  await setup(page);
  await setup(other);
  await button(page, "复制").click();
  await button(page, "复制").click();
  await expect(art(page)).toHaveCount(3);
  await expect(banner(other)).toContainText("已保存版本有 3 个");
  const original = await shared(page);
  await button(other, "镜像").click();
  await expect(art(other)).toHaveCSS("transform", /matrix\(-1,/);
  await button(other, "撤销").click();
  await button(other, "重做").click();
  await expect(art(other)).toHaveCSS("transform", /matrix\(-1,/);
  expect(await shared(other)).toBe(original);
  await other.reload();
  await open(other);
  await expect(banner(other)).toContainText("本页有 1 个图层");
  await expect(art(other)).toHaveCSS("transform", /matrix\(-1,/);
  await expect(button(other, "载入已保存版本")).toBeInViewport({ ratio: 0.98 });
  const replace = button(other, "用本页版本覆盖");
  await expect(replace).toBeInViewport({ ratio: 0.98 });
  await other.screenshot({ path: info.outputPath("canvas-conflict.png"), scale: "css" });
  if (isMobile) await replace.tap();
  else await replace.press("Enter");
  await expect(banner(other)).toHaveCount(0);
  await expect(banner(page)).toContainText("已保存版本有 1 个");
  await expect(art(page)).toHaveCount(3);
  await button(page, "返回").click();
  await open(page);
  await expect(art(page)).toHaveCount(3);
  await button(page, "载入已保存版本").click();
  await expect(art(page)).toHaveCount(1);
  await expect(art(page)).toHaveCSS("transform", /matrix\(-1,/);
  await expect(button(page, "撤销")).toBeDisabled();
  await expect(banner(page)).toHaveCount(0);
  expect(await page.evaluate(key => sessionStorage.getItem(key), backup)).toBeNull();
  await other.close();
});

test("未收到跨页通知也须核对快照，其他项目写入不产生冲突", async ({ page, context }) => {
  const other = await context.newPage();
  await other.addInitScript(() => window.addEventListener("storage", event => event.stopImmediatePropagation()));
  await setup(page);
  await setup(other);
  await other.evaluate(() => localStorage.setItem("pf:scene:1:prj_other", "[]"));
  await button(page, "复制").click();
  await expect.poll(() => shared(page)).not.toBeNull();
  await expect(banner(page)).toHaveCount(0);
  await expect(banner(other)).toHaveCount(0);
  const original = await shared(page);
  await button(other, "镜像").click();
  await expect(banner(other)).toContainText("已保存版本有 2 个");
  expect(await shared(other)).toBe(original);
  await button(page, "复制").click();
  await expect.poll(async () => JSON.parse((await shared(page))!).length).toBe(3);
  await button(other, "用本页版本覆盖").click();
  await expect(banner(other)).toContainText("已保存版本有 3 个");
  await button(other, "载入已保存版本").click();
  await expect(art(other)).toHaveCount(3);
  await expect(button(other, "撤销")).toBeDisabled();
  await other.close();
});

test("两种存储均不可写时保留画布，离开前确认，恢复存储后可以重试", async ({ page }) => {
  await page.addInitScript(({ shared, tab }) => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === shared || key === tab) throw new DOMException("Storage full", "QuotaExceededError");
      return write.call(this, key, value);
    };
    window.addEventListener("fixture-storage-ready", () => { Storage.prototype.setItem = write; }, { once: true });
  }, { shared: storage, tab: backup });
  await setup(page);
  await button(page, "复制").click();
  await expect(banner(page)).toContainText("存储不可用");
  await expect(art(page)).toHaveCount(2);
  expect(await shared(page)).toBeNull();
  page.once("dialog", dialog => dialog.dismiss());
  await page.keyboard.press("Escape");
  await expect(art(page)).toHaveCount(2);
  await page.evaluate(() => window.dispatchEvent(new Event("fixture-storage-ready")));
  await button(page, "重试").click();
  await expect(banner(page)).toHaveCount(0);
  await button(page, "返回").click();
  await open(page);
  await expect(art(page)).toHaveCount(2);
});

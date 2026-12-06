import { expect, test } from "@playwright/test";
import { recentProject } from "./studio-fixture";

test("资产库可以筛选、播放、对比修订并下载选中版本", async ({ page, isMobile }) => {
  const { id } = recentProject;
  const assetId = "ast_test_scout";
  const revisions = ["rev_new", "rev_old"].map((revisionId, index) => ({
    id: revisionId, number: 2 - index, status: "approved", styleRevisionId: null, origin: "generation",
    payload: { action: "wave" }, payloadDigest: "a".repeat(64), technicalReport: null,
    files: [
      { id: "fil_" + revisionId, role: "normalized", mime: "image/png", metadata: { width: 32, height: 16 } },
      { id: "meta_" + revisionId, role: "metadata", mime: "application/json", metadata: {} },
    ],
  }));
  await page.route("**/api/v1/projects**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/v1/projects") return route.fulfill({ json: { projects: [recentProject] } });
    if (url.pathname.endsWith("/assets/search")) {
      const match = url.searchParams.get("q") === "侦察" && url.searchParams.get("family") === "character" &&
        url.searchParams.get("form") === "clip" && url.searchParams.get("status") === "approved";
      return route.fulfill({ json: { total: match ? 1 : 0, page: 1, limit: 20,
        assets: match ? [{ id: assetId, name: "发条侦察兵", family: "character",
          kind: "clip", status: "approved", form: "clip", coverFileId: "fil_rev_new",
          coverFrame: { width: 32, height: 16, rect: [0, 0, 16, 16] } }] : [] } });
    }
    if (url.pathname.includes("/media/meta_")) {
      return route.fulfill({ json: { preview: { kind: "animation", playback: "loop", frames: [
        { name: "pose1", rect: [0, 0, 16, 16], durationMs: 150 },
        { name: "pose2", rect: [16, 0, 16, 16], durationMs: 150 },
      ] } } });
    }
    if (url.pathname.includes("/media/fil_")) {
      const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
      return route.fulfill({ contentType: "image/png", body: png });
    }
    return route.fulfill({ json: {
      asset: { id: assetId, name: "发条侦察兵", approvedRevisionId: revisions[0]!.id },
      revisions, tags: [], lineage: {},
    } });
  });
  await page.goto(`/library?project=${id}`);
  await expect(page.getByRole("heading", { name: "资产库" })).toBeVisible();
  const search = page.getByRole("searchbox", { name: "资产名称或 ID" });
  await search.fill("侦察");
  await page.getByRole("combobox", { name: "类别" }).selectOption("character");
  await page.getByRole("combobox", { name: "产物形态" }).selectOption("clip");
  await page.getByRole("combobox", { name: "状态" }).selectOption("approved");
  if (isMobile) await page.getByRole("button", { name: "检索资产" }).tap();
  else await search.press("Enter");
  const results = page.getByRole("region", { name: "检索资产" });
  await expect(results.getByRole("status")).toHaveText(/1 项资产/);
  await page.getByRole("link", { name: "列表视图" }).click();
  await expect(page.locator(".pf-library-grid")).toHaveAttribute("data-view", "list");
  await page.getByRole("link", { name: /发条侦察兵/ }).click();
  await expect(page.getByRole("heading", { name: "发条侦察兵" })).toBeVisible();
  if (isMobile) await expect(results).toBeHidden();
  else await expect(results).toBeVisible();
  const scrubber = page.getByRole("slider", { name: "帧", exact: true });
  await expect(scrubber).toHaveAttribute("aria-valuetext", "1 / 2");
  await page.getByRole("button", { name: "帧 2", exact: true }).click();
  await expect(scrubber).toHaveAttribute("aria-valuetext", "2 / 2");
  await page.getByRole("combobox", { name: "对照修订" }).selectOption("rev_old");
  await expect(page).toHaveURL(/compare=rev_old/);
  await page.reload();
  await expect(page.getByRole("heading", { name: /修订 #1/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /修订 #2/ })).toBeVisible();
  await page.getByRole("combobox", { name: "查看修订" }).selectOption("rev_old");
  await expect(page).toHaveURL(/revision=rev_old/);
  await expect(page.getByRole("combobox", { name: "对照修订" })).toHaveValue("");
  await page.getByRole("radio", { name: "GIF", exact: true }).check();
  const fileRequest = page.waitForResponse(response => response.url().includes("/media/fil_rev_old/download?"));
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "下载 GIF 动画", exact: true }).click();
  const fileResponse = await fileRequest;
  expect(fileResponse.ok()).toBe(true);
  expect(new URL(fileResponse.url()).searchParams.get("format")).toBe("gif");
  expect((await download).suggestedFilename()).toBe("pixelforge-rev_old.gif");
  if (isMobile) {
    await page.getByRole("link", { name: "返回资产库" }).click();
    await expect(results).toBeVisible();
    await expect(search).toHaveValue("侦察");
    await expect(page.getByRole("combobox", { name: "类别" })).toHaveValue("character");
  }
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});

test("接入页可以重新检查 API、切换客户端并复制项目配置", async ({ page }) => {
  await page.addInitScript(() => {
    let value = "";
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async (text: string) => { value = text; },
      readText: async () => value,
    } });
  });
  let healthy = false;
  await page.route("**/api/v1/projects", route => route.fulfill({ json: { projects: [recentProject] } }));
  await page.route("**/api/v1/health", route => route.fulfill({ status: healthy ? 200 : 503, json: { ok: healthy } }));
  await page.goto("/integrations");
  await expect(page.getByRole("status")).toHaveText("本地 API 无法访问");
  healthy = true;
  await page.getByRole("button", { name: "重新检查" }).click();
  await expect(page.getByRole("status")).toHaveText("本地 API 可访问");
  const copy = page.getByRole("button", { name: "复制配置" });
  await expect(copy).toBeDisabled();
  await page.getByRole("combobox", { name: "授权项目" }).selectOption(recentProject.id);
  const directory = page.getByRole("textbox", { name: "PixelForge 仓库绝对路径" });
  await directory.fill("PixelForge");
  await expect(directory).toHaveAttribute("aria-invalid", "true");
  await expect(copy).toBeDisabled();
  await directory.fill("C:/Dev/PixelForge");
  await expect(page.getByRole("heading", { name: "Codex" })).toBeVisible();
  await expect(page.getByText(/mcp_servers.pixelforge.env/)).toContainText(recentProject.id);
  await copy.click();
  await expect(page.getByText("配置已复制")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("[mcp_servers.pixelforge]");
  await page.getByRole("button", { name: "Claude Code JSON" }).click();
  await expect(page.getByRole("heading", { name: "Claude Code" })).toBeVisible();
  await copy.click();
  await expect(page.getByText("配置已复制")).toBeVisible();
  expect(JSON.parse(await page.evaluate(() => navigator.clipboard.readText())).mcpServers.pixelforge).toEqual({
    command: "bun", args: ["run", "C:/Dev/PixelForge/src/client/mcp.ts"], env: { PIXELFORGE_MCP_PROJECT_ID: recentProject.id },
  });
  await expect(page.getByRole("link", { name: "查看项目任务" })).toHaveAttribute("href", new RegExp(recentProject.id));
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.getByRole("heading", { name: "MCP integration" })).toBeVisible();
});

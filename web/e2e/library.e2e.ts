import { expect, test } from "@playwright/test";
import { recentProject } from "./studio-fixture";

test("资产库可以检索、分享筛选链接并对比历史修订", async ({ page, isMobile }) => {
  const { id } = recentProject;
  const assetId = "ast_test_scout";
  const revisions = ["rev_new", "rev_old"].map((revisionId, index) => ({
    id: revisionId, number: 2 - index, status: "approved", styleRevisionId: null, origin: "generation",
    payload: { action: "wave" }, payloadDigest: "a".repeat(64), files: [], technicalReport: null,
  }));
  await page.route("**/api/v1/projects**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/v1/projects") return route.fulfill({ json: { projects: [recentProject] } });
    if (url.pathname.endsWith("/assets/search")) {
      const q = url.searchParams.get("q");
      return route.fulfill({ json: { total: q === "侦察" ? 1 : 0, page: 1, limit: 20,
        assets: q === "侦察" ? [{ id: assetId, name: "发条侦察兵", family: "character",
          kind: "clip", status: "approved", form: "clip", coverFileId: null }] : [] } });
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
  if (isMobile) await page.getByRole("button", { name: "检索资产" }).tap();
  else await search.press("Enter");
  await expect(page.getByRole("status")).toHaveText(/1 项资产/);
  await page.getByRole("link", { name: /发条侦察兵/ }).click();
  await expect(page.getByRole("heading", { name: "发条侦察兵" })).toBeVisible();
  await page.getByRole("combobox", { name: "对照修订" }).selectOption("rev_old");
  await expect(page).toHaveURL(/compare=rev_old/);
  await page.reload();
  await expect(page.getByRole("heading", { name: /修订 #1/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /修订 #2/ })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});

test("接入页显示实际状态和按项目生成的 Codex 配置", async ({ page }) => {
  await page.route("**/api/v1/projects", route => route.fulfill({ json: { projects: [recentProject] } }));
  await page.route("**/api/v1/health", route => route.fulfill({ json: { ok: true } }));
  await page.goto("/integrations");
  await expect(page.getByRole("status")).toHaveText("本地 API 可访问");
  await page.getByRole("combobox", { name: "授权项目" }).selectOption(recentProject.id);
  await page.getByRole("textbox", { name: "PixelForge 仓库绝对路径" }).fill("C:/Dev/PixelForge");
  await expect(page.getByRole("heading", { name: "Codex" })).toBeVisible();
  await expect(page.getByText(/mcp_servers.pixelforge.env/)).toContainText(recentProject.id);
  await expect(page.getByRole("link", { name: "查看项目任务" })).toHaveAttribute("href", new RegExp(recentProject.id));
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.getByRole("heading", { name: "MCP integration" })).toBeVisible();
});

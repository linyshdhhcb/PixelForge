import { expect, test } from "@playwright/test";
import { recentProject } from "./studio-fixture";

const stone = {
  id: "ast_stone", projectId: recentProject.id, projectName: recentProject.name, name: "青石路",
  family: "texture", form: "tile", kind: "ground", status: "approved", motion: "static",
  coverFileId: null, createdAt: "2026-12-05T09:30:00.000Z",
};

test("瓦片集和单张瓦片可互换筛选，保留项目、交付版和列表范围并重置分页", async ({ page }, info) => {
  await page.route("**/api/v1/projects", route => route.fulfill({ json: { projects: [recentProject] } }));
  await page.route("**/api/v1/assets/search?*", route => {
    const q = new URL(route.request().url()).searchParams;
    const assets = q.get("form") === "tile" && !q.has("family") ? [stone] : [];
    return route.fulfill({ json: { assets, page: 1, limit: 20, total: assets.length } });
  });
  const scope = { view: "list", project: recentProject.id, deliverySet: "set_42", status: "approved", tag: "道路", q: "青石" };
  await page.goto("/library?" + new URLSearchParams({ ...scope, family: "tileset", page: "3" }));
  await page.getByRole("heading", { name: /资产库/ }).waitFor();
  await expect(page.locator('select[name="family"]')).toHaveValue("tileset");
  await expect(page.locator('select[name="family"] option[value="tileset"]')).toHaveText("瓦片集");
  await expect(page.locator(".pf-library-placeholder")).toBeVisible();
  await page.getByRole("link", { name: "改查单张瓦片" }).click();
  await expect(page.getByRole("link", { name: /青石路/ })).toBeVisible();
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({ ...scope, form: "tile" });
  await expect(page.locator('select[name="form"]')).toBeVisible();
  await expect(page.locator('select[name="form"]')).toHaveValue("tile");
  await expect(page.locator('select[name="form"] option[value="tile"]')).toHaveText("单张瓦片");
  await page.screenshot({ path: info.outputPath("single-tile.png"), scale: "css" });
  await page.getByRole("link", { name: "改查瓦片集" }).click();
  await expect(page.locator(".pf-library-placeholder")).toBeVisible();
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({ ...scope, family: "tileset" });
});

test("待审核卡片打开候选版，驳回需明确填写原因且保留当前批准版", async ({ page }, info) => {
  const writes: unknown[] = [];
  const revisions = ["candidate", "approved"].map((status, index) => ({
    id: "rev_" + (2 - index), number: 2 - index, status, styleRevisionId: null,
    origin: "generation", payload: {}, payloadDigest: "a".repeat(64), technicalReport: null, files: [],
  }));
  await page.route("**/api/v1/**", route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/v1/projects") return route.fulfill({ json: { projects: [recentProject] } });
    if (url.pathname === "/api/v1/assets/search") {
      const pending = url.searchParams.get("status") === "candidate";
      const assets = pending ? (writes.length ? [] : [{ ...stone, status: "candidate", revisionId: "rev_2" }])
        : [{ ...stone, revisionId: "rev_1" }];
      return route.fulfill({ json: { assets, page: 1, limit: 20, total: assets.length } });
    }
    if (url.pathname.endsWith("/assets/ast_stone/reviews")) {
      writes.push(route.request().postDataJSON());
      revisions[0]!.status = "rejected";
      return route.fulfill({ json: {} });
    }
    if (url.pathname.endsWith("/assets/ast_stone")) return route.fulfill({ json: {
      asset: { ...stone, approvedRevisionId: "rev_1" }, revisions, tags: [], lineage: {},
    } });
    return route.fallback();
  });
  await page.goto("/library?status=candidate");
  const card = page.getByRole("link", { name: /青石路/ });
  await expect(card).toHaveAttribute("href", /revision=rev_2/);
  await card.click();
  const revision = page.getByRole("combobox", { name: "查看修订" });
  await expect(revision).toHaveValue("rev_2");
  const reject = page.getByRole("button", { name: "驳回修订" });
  await reject.click();
  const reason = page.getByLabel("驳回原因");
  await reason.fill("   ");
  const submit = page.getByRole("button", { name: "确认驳回" });
  await expect(submit).toBeDisabled();
  await reason.press("Escape");
  await expect(reject).toBeFocused();
  await reject.click();
  await reason.fill(" 边缘有白线 ");
  await page.screenshot({ path: info.outputPath("candidate.png"), scale: "css" });
  page.once("dialog", dialog => dialog.dismiss());
  await submit.click();
  expect(writes).toEqual([]);
  page.once("dialog", dialog => dialog.accept());
  await submit.click();
  await expect(page.locator("#asset-detail .pf-library-state")).toHaveText("已驳回");
  expect(writes).toEqual([{ decision: "reject", revisionId: "rev_2", expectedActiveRevisionId: "rev_1", reason: "边缘有白线" }]);
  await page.getByRole("link", { name: "返回资产库" }).click();
  await expect(page.locator(".pf-library-placeholder")).toBeVisible();
  await page.getByRole("link", { name: "清除筛选" }).click();
  await card.click();
  await expect(revision).toHaveValue("rev_1");
});

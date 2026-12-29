import { expect, test } from "@playwright/test";
import { mockStudioApi, recentProject } from "./studio-fixture";

const profile = "godot-scene-v1";
const path = `/studio/projects/${recentProject.id}/delivery?format=${profile}`;
const api = `**/api/v1/projects/${recentProject.id}/exports/`;
function prepared(setId = "release") {
  return {
    profile, setId, converter: "pixelforge.scene/1.0.0", interaction: "use-" + setId, snapshot: "e".repeat(64),
    revisionIds: ["hero", "use-" + setId, "tiles"], dependencies: ["tiles"], files: 5, strategy: "single",
    bytes: setId === "release" ? 8192 : 4096, digest: (setId === "release" ? "a" : "b").repeat(64),
    versions: [{ id: "history", number: 1, current: false }, { id: "release", number: 2, current: true }],
  };
}

test("Godot 场景预检标明源大小，切换后只提交所选场景的快照", async ({ page }) => {
  await mockStudioApi(page);
  const commits: unknown[] = [];
  await page.route(api + "scene-preview", route => {
    const request = route.request().postDataJSON();
    expect(request.profile).toBe(profile);
    return route.fulfill({ json: prepared(request.setId) });
  });
  await page.route(api + "scene", route => {
    commits.push({ body: route.request().postDataJSON(), key: route.request().headers()["idempotency-key"] });
    return route.fulfill({ status: 409, json: { code: "revision_conflict" } });
  });
  await page.goto(path);
  const panel = page.locator("#delivery-output");
  const build = panel.getByRole("button", { name: "打包 Godot 工程" });
  await expect(panel).toContainText("8,192 B");
  await expect(panel).toContainText("Main.tscn");
  await expect(panel).toContainText("尚未在 Godot 中导入复核");
  await panel.getByLabel("场景版本").selectOption("history");
  await expect(panel).toContainText("4,096 B");
  await expect(panel).not.toContainText("8,192 B");
  expect(commits).toHaveLength(0);
  await build.click();
  await expect(panel.getByRole("alert")).toContainText("修订已更新");
  await expect(build).toHaveCount(0);
  const { digest, setId, interaction } = prepared("history");
  expect(commits).toEqual([{ body: { setId, profile, digest, interaction }, key: "scene-" + digest }]);
  await panel.getByRole("button", { name: "重新检查" }).click();
  await expect(build).toBeEnabled();
  expect(commits).toHaveLength(1);
});

test("Godot 场景缺件可定位，回到交付版只执行预检", async ({ page }) => {
  await mockStudioApi(page);
  const badRevision = "rev_" + "x".repeat(100);
  const posts: string[] = [];
  page.on("request", request => {
    if (request.method() === "POST" && request.url().includes("/exports")) posts.push(new URL(request.url()).pathname);
  });
  await page.route(api + "scene-preview", route => route.request().postDataJSON().setId === "history"
    ? route.fulfill({ status: 422, json: { code: "coverage_incomplete", details: { reason: "invalid_scene_file", revisionId: badRevision } } })
    : route.fulfill({ json: prepared() }));
  await page.goto(path + "&sceneSet=history");
  const panel = page.locator("#delivery-output");
  await expect(panel.getByRole("alert")).toContainText(badRevision);
  await expect(panel.getByRole("alert")).toContainText("缺失或损坏");
  await expect(panel.getByRole("button", { name: "打包 Godot 工程" })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await panel.getByRole("button", { name: "回到交付版" }).click();
  await expect(panel.getByLabel("场景版本")).toHaveValue("release");
  await expect(panel.getByRole("alert")).toHaveCount(0);
  expect(posts.length).toBeGreaterThanOrEqual(2);
  expect(posts.every(url => url.endsWith("/exports/scene-preview"))).toBe(true);
});

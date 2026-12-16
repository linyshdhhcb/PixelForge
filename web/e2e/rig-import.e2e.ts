import { expect, test } from "@playwright/test";
import { recentProject } from "./studio-fixture";

test("从资产库上传骨骼模型并预览指定动画", async ({ page }) => {
  const project = recentProject.id;
  const source = { id: "upl_rig", name: "Rig.glb", sha256: "a".repeat(64), format: "glb", license: "CC0-1.0", credit: "",
    jointCount: 24, triangles: 576, animations: [{ index: 0, name: "Walk", durationMs: 160, available: true }] };
  const jobId = "job_rig";
  let sourceUploaded = false;
  await page.route("**/api/v1/**", async route => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname === "/api/v1/projects") return route.fulfill({ json: { projects: [recentProject] } });
    if (pathname.endsWith("/assets/search")) return route.fulfill({ json: { assets: [], total: 0, page: 1, limit: 20 } });
    if (pathname.endsWith("/rig-sources")) {
      if (request.method() === "POST") {
        expect(request.headers()["content-type"]).toBe("application/octet-stream");
        sourceUploaded = true;
        return route.fulfill({ status: 201, json: { source, created: true } });
      }
      return route.fulfill({ json: { sources: sourceUploaded ? [source] : [] } });
    }
    if (pathname.endsWith("/rig-bakes")) {
      expect(request.postDataJSON()).toMatchObject({ sourceId: source.id, animation: 0, direction: "E", size: 64 });
      return route.fulfill({ status: 202, json: { jobId } });
    }
    if (pathname.endsWith(`/jobs/${jobId}`)) return route.fulfill({ json: { job: { id: jobId, state: "succeeded",
      result: { sourceId: source.id, animation: 0, fileStem: "rig-walk",
        output: { assetId: "ast_rig", revisionId: "rev_rig", fileId: "fil_rig", metadataFileId: "fil_json",
          width: 128, height: 64, title: "Rig · Walk · E", preview: { kind: "animation", playback: "loop",
            frames: [{ name: "f1", rect: [0, 0, 64, 64], durationMs: 80 }, { name: "f2", rect: [64, 0, 64, 64], durationMs: 80 }] } } } } } });
    return route.fulfill({ status: 404 });
  });

  await page.goto(`/library?project=${project}`);
  await page.getByRole("link", { name: "导入骨骼模型" }).click();
  await page.getByLabel("模型文件").setInputFiles({ name: "Rig.glb", mimeType: "application/octet-stream", buffer: Buffer.from("fixture") });
  await page.getByLabel("素材许可").selectOption("CC0-1.0");
  await page.getByRole("button", { name: "导入模型" }).click();
  await expect(page.getByLabel("原始动画")).toHaveValue("0");
  await page.getByRole("button", { name: "生成像素动画" }).click();
  await expect(page.getByRole("heading", { name: "Rig · Walk · E" })).toBeVisible();
  await page.getByRole("button", { name: "播放动画", exact: true }).click();
  await expect(page.locator("[data-frame=f2]")).toBeVisible();
  await expect(page.getByRole("button", { name: "下载 GIF 动画" })).toBeVisible();
  await page.locator(".pf-studio-formats select").selectOption("png");
  await expect(page.getByRole("button", { name: "下载精灵图集" })).toBeVisible();
  await expect(page.getByRole("link", { name: "下载动画 JSON" })).toHaveAttribute("href", /format=json&name=rig-walk/);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Rig · Walk · E" })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});

import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import type { SlotOutput } from "../../src/contracts/asset-plan";
import { createdProjectId, fixtureSummary, mockStudioApi, plan, recentProject } from "./studio-fixture";

type File = { id: string; fileKey: string; sha256: string; bytes: number; mime: string; data: string };
test("从工作台下载体素文件，交付预检说明项目包只含二维封面", async ({ page, isMobile }, info) => {
  const files: File[] = JSON.parse(execFileSync("bun", ["--no-env-file", "tests/benchmarks/voxel/browser-fixture.ts","--sections"],
    { cwd: resolve(__dirname, "../.."), windowsHide: true, encoding: "utf8" }));
  const file = (key: string) => {
    const { id, sha256, bytes } = files.find(file => file.fileKey === key)!;
    return { fileId: id, sha256, bytes };
  };
  const project = { ...recentProject, id: createdProjectId };
  const root = "/studio/projects/" + project.id;
  const slot = { ...plan.slots[0]!, spec: { ...plan.slots[0]!.spec, size: 64, production: "voxel-static",
    variant: { key: "default", label: "默认" }, voxel: { grid: 32, cellPx: 64 } },
    engine: { id: "voxel", version: "3.0.0", modelRuns: 1, outputBytes: 4194304 } };
  const output: SlotOutput = {
    ...file("prop"), assetId: "ast_chest", revisionId: "rev_voxel", title: "铜边宝箱", width: 64, height: 64,
    metadataFileId: file("metadata").fileId, auxiliary: [{ ...file("atlas"), width: 512, height: 64, key: "atlas" }],
    modelFiles: [{ ...file("glb-model"), format: "glb" }, { ...file("vox-source"), format: "vox" },
      { ...file("voxel-recipe"), format: "voxel-recipe" }],
  };
  await mockStudioApi(page);
  const summary = {
    ...fixtureSummary(project), latest: { planId: "apn_voxel", plan: { ...plan, slots: [slot] }, prompt: output.title, model: "fixture" },
    totals: { planned: 1, generated: 1, passed: 1, pending: 0, failed: 0 },
    variants: [{ id: slot.id, planId: "apn_voxel", slot, status: "passed", artifact: output, originalRevisionId: output.revisionId,
      hasCandidate: false, runId: null, automatic: false }],
  };
  await page.route("**/generation/workspace-summary**", route => route.fulfill({ json: summary }));
  await page.route("**/generation/workspace-activity**", route => route.fulfill({
    contentType: "text/event-stream", body: "retry: 1000\ndata: " + JSON.stringify(summary) + "\n\n",
  }));
  await page.route("**/generation/capabilities", route => route.fulfill({ json: { voxel: false } }));
  await page.route("**/media/**", route => {
    const url = new URL(route.request().url());
    const item = files.find(f => url.pathname.endsWith("/media/" + f.id) || url.pathname.endsWith("/media/" + f.id + "/download"));
    if (!item) return route.fallback();
    if (url.searchParams.get("format") === "voxel-zip") return route.fulfill({ status: 422, json: { code: "invalid_file_checksum" } });
    return route.fulfill({ body: Buffer.from(item.data, "base64"), contentType: item.mime });
  });
  const revisionIds = [output.revisionId];
  await page.route("**/exports/preview", route => route.fulfill({ json: {
    revisionIds, digest: plan.digest, problems: [], partitions: [{ revisionIds, dependencies: [], warnings: ["voxel_cover_only"],
      contentBytes: output.bytes, files: [{ path: "items/chest.png", bytes: output.bytes }], manifest: { entries: [] } }],
  } }));
  await page.goto(root + "/agent?workbench=classic");
  const downloads = page.locator(".pf-voxel-downloads");
  await expect(downloads).toHaveAttribute("data-revision", output.revisionId);
  await expect(page.locator(".pf-voxel-preview")).toHaveAttribute("data-mode", "atlas");
  await expect(page.getByRole("button", { name: "仅修改配色" })).toHaveCount(0);
  const stack=page.locator(".pf-slice-stack");
  await stack.locator(":scope > summary").click();
  const rotate=stack.getByRole("slider").first();
  await rotate.press("ArrowRight");
  await expect(rotate).toHaveValue("46");
  await stack.getByRole("slider").last().press("ArrowRight");
  await expect(stack.getByRole("slider").last()).toHaveValue("3");
  await stack.scrollIntoViewIfNeeded();
  await stack.screenshot({path:info.outputPath("slices.png")});
  const [png]=await Promise.all([page.waitForEvent("download"),stack.getByRole("link").click()]);
  expect(png.suggestedFilename()).toBe("slices.png");
  await stack.locator(":scope > summary").click();
  const glb = downloads.locator("[data-file=glb]");
  const response = page.waitForResponse("**/media/" + file("glb-model").fileId + "/download?format=glb");
  const [download] = await Promise.all([page.waitForEvent("download"), isMobile ? glb.tap() : glb.click()]);
  expect((await response).headers()["content-type"]).toContain("model/gltf-binary");
  expect(download.suggestedFilename()).toBe(output.revisionId + "-model.glb");
  const vox = downloads.locator("[data-file=vox]");
  const [source] = await Promise.all([page.waitForEvent("download"), isMobile ? vox.tap() : vox.press("Enter")]);
  expect(source.suggestedFilename()).toBe(output.revisionId + "-model.vox");
  expect(await source.failure()).toBeNull();
  await page.screenshot({ path: info.outputPath("ux-05-vox.png"), scale: "css" });
  await page.screenshot({ path: info.outputPath("voxel-workbench.png"), fullPage: true });
  await downloads.locator("[data-file=voxel-zip]").click();
  await expect(downloads.getByRole("alert")).toBeVisible();
  await expect(glb).toBeEnabled();
  await page.screenshot({ path: info.outputPath("voxel-download-error.png"), fullPage: true });
  await page.goto(root + "/delivery?revisionId=" + output.revisionId);
  await expect(downloads).toHaveAttribute("data-revision", output.revisionId);
  await expect(page.locator("#delivery-output .pf-voxel-warning")).toContainText("二维封面");
  await expect(page.getByRole("button",{name:"打包项目 ZIP（体素仅封面）"})).toBeVisible();
  await expect(downloads.getByRole("button",{name:"下载单件体素 ZIP"})).toBeVisible();
  await page.getByRole("button", { name: "预检交付包" }).click();
  await expect(page.locator("#package-manifest .pf-voxel-warning")).toContainText("二维封面");
  await expect(page.locator("#package-manifest")).toContainText("items/chest.png");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.screenshot({ path: info.outputPath("voxel-delivery.png"), fullPage: true });
});

import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import type { ReferenceVoxelResult, ReferenceVolume } from "../../src/contracts/reference-voxel";
import { createdProjectId as projectId, fixtureSummary, mockStudioApi, plan, recentProject } from "./studio-fixture";

type FileData = { data: string; bytes: number; sha256: string };
type BrowserFixture = {
  files: (FileData & { fileKey: string; mime: string; id: string })[];
  source: FileData; volume: ReferenceVolume; colors: string[]; bounds: number[];
};
let data: BrowserFixture;
test.beforeAll(() => {
  data = JSON.parse(execFileSync("bun", ["--no-env-file", "tests/benchmarks/voxel/reference-browser-fixture.ts"],
    { cwd: resolve(__dirname, "../.."), windowsHide: true, encoding: "utf8" }));
});

async function setup(page: Page, mobile: boolean, corrupt = false) {
  await mockStudioApi(page);
  const base = "/api/v1/projects/" + projectId;
  const path = base + "/assets/original/reference-voxel";
  const source = { assetId: "original", revisionId: "rev_source", fileId: "fil_source", title: "试作 I003",
    width: 32, height: 32, sha256: data.source.sha256, bytes: data.source.bytes };
  const first = plan.slots[0]!;
  const slot = { ...first, id: "item", spec: { ...first.spec, name: source.title, size: 32 } };
  const summary = fixtureSummary({ ...recentProject, id: projectId }, {
    variants: [{ id: slot.id, slot, status: "passed", artifact: source, planId: "plan_source", originalRevisionId: source.revisionId,
      hasCandidate: false, runId: null, automatic: false, error: null }],
    totals: { planned: 1, generated: 1, passed: 1, pending: 0, failed: 0 },
  });
  const file = (key: string) => {
    const { id, sha256, bytes } = data.files.find(f => f.fileKey === key)!;
    return { fileId: id, sha256, bytes };
  };
  const actions: string[] = [], unexpected: string[] = [], requested: string[] = [];
  let result: ReferenceVoxelResult | undefined;
  let enabled = !corrupt;
  page.on("request", request => {
    const url = new URL(request.url());
    if (request.method() === "POST" && url.pathname.startsWith("/api/") &&
      url.pathname !== path && !url.pathname.endsWith("/reference-preview")) unexpected.push(url.pathname);
  });
  await page.route("**/generation/capabilities", route => route.fulfill({ json: { voxel: enabled } }));
  await page.route("**/generation/workspace-summary**", route => route.fulfill({ json: summary }));
  await page.route("**/generation/workspace-activity**", route => route.fulfill({
    contentType: "text/event-stream", body: "retry: 5000\ndata: " + JSON.stringify(summary) + "\n\n",
  }));
  await page.route("**" + base + "/assets/original/revisions", route => route.fulfill({
    json: { revisions: [{ id: source.revisionId, status: "approved", number: 3 }] },
  }));
  await page.route("**" + base + "/media/**", route => {
    const media = new URL(route.request().url()).pathname.split("/media/")[1]!.split("/")[0];
    if (media === source.fileId) return route.fulfill({ contentType: "image/png", body: Buffer.from(data.source.data, "base64") });
    const item = data.files.find(f => f.id === media);
    if (!item || result?.status !== "approved") { unexpected.push(media!); return route.abort(); }
    return route.fulfill({ contentType: item.mime, body: Buffer.from(item.data, "base64") });
  });
  await page.route("**" + base + "/assets/original/reference-preview", route => {
    expect(route.request().postDataJSON()).toEqual({ revisionId: source.revisionId });
    return route.fulfill({ json: { ...source, projectId, number: 3, origin: "generation", styleRevisionId: null,
      colors: data.colors, bounds: data.bounds } });
  });
  await page.route("**" + path + "/*/*", route => {
    const url = new URL(route.request().url());
    const kind = url.pathname.split("/").at(-1);
    expect(url.pathname).toBe(path + "/" + result?.artifact.revisionId + "/" + kind);
    expect(url.search).toBe("");
    expect(result?.status).toBe("candidate");
    requested.push(kind!);
    const item = data.files.find(f => f.fileKey === (kind === "atlas" ? "atlas" : "glb-model"))!;
    const body = Buffer.from(item.data, "base64");
    if (corrupt) body[body.length - 1] ^= 1;
    return route.fulfill({ contentType: item.mime, body });
  });
  await page.route("**" + path, route => {
    const payload = route.request().postDataJSON();
    const ref = { revisionId: source.revisionId, sha256: source.sha256 };
    if (payload.action === "inspect") {
      expect(payload).toEqual({ ...ref, action: "inspect" });
      return route.fulfill({ json: { results: result?.status === "rejected" || !result ? [] : [result] } });
    }
    actions.push(payload.action);
    if (payload.action === "create") {
      expect(payload).toEqual({ ...ref, action: "create", requestId: expect.stringMatching(/^[a-f0-9-]{36}$/),
        consent: "local-only", maxOutputBytes: 4194304, productionMode: "agent", volume: data.volume });
      result = { projectId, number: 1, volume: data.volume, status: "candidate", artifact: {
        ...file("prop"), assetId: "ast_model", revisionId: "rev_model" + actions.length, title: "试作 I003 · 体素",
        width: 64, height: 64, metadataFileId: file("metadata").fileId,
        auxiliary: [{ ...file("atlas"), width: 512, height: 64, key: "atlas" }],
        modelFiles: [{ ...file("glb-model"), format: "glb" }, { ...file("vox-source"), format: "vox" },
          { ...file("voxel-recipe"), format: "voxel-recipe" }],
      } };
    } else {
      expect(payload).toEqual({ ...ref, action: payload.action, resultId: result!.artifact.revisionId });
      result!.status = payload.action === "adopt" ? "approved" : "rejected";
    }
    return route.fulfill({ json: result });
  });
  const root = page.locator(".pf-studio-lab");
  const url = "/studio/projects/" + projectId + "/agent?slotId=item";
  await page.goto(url);
  if (corrupt) {
    if (mobile) await root.getByRole("button", { name: "详情", exact: true }).tap();
    await expect(root.getByText("V3 已采用").first()).toBeVisible();
    await expect(root.getByRole("button", { name: "制作静态体素" })).toHaveCount(0);
    enabled = true;
    await page.reload();
    await page.locator(".pf-theme").click();
    await page.getByRole("button", { name: "English" }).click();
  }
  if (mobile) await root.getByRole("button", { name: corrupt ? "Details" : "详情", exact: true }).tap();
  await expect(root.getByRole("button", { name: /从此版本继续|Continue from this version/ })).toHaveCount(0);
  const title = corrupt ? "Make a static voxel model" : "制作静态体素";
  const trigger = root.getByRole("button", { name: title });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: title });
  const button = (name: string) => dialog.getByRole("button", { name, exact: true });
  await expect(dialog).toContainText("32 × 32 px · PNG");
  await button(corrupt ? "Lock reference" : "锁定参考图").click();
  const consent = dialog.getByRole("checkbox");
  const build = button(corrupt ? "Build voxel candidate" : "制作体素候选");
  await expect(build).toBeDisabled();
  const grid = dialog.getByLabel(/网格|Grid/);
  await grid.selectOption("48");
  await expect(dialog).toContainText(corrupt ? "40 layers" : "40 层");
  await grid.selectOption("32");
  const back = dialog.getByLabel(/背面配色|Back colors/);
  await expect(back).toHaveValue("wrap");
  await back.selectOption("plain");
  await back.selectOption("wrap");
  await consent.check();
  await dialog.getByLabel(/厚度上限|Max depth/).fill("14");
  await expect(consent).not.toBeChecked();
  await dialog.getByLabel(/边缘|Edges/).selectOption("bevel");
  await consent.check();
  return { dialog, button, trigger, actions, requested, unexpected, build };
}

test("R02 本机 PNG 制作、八向、采用、下载与切片入口", async ({page, isMobile}, info) => {
  test.slow();
  const { dialog, button, trigger, actions, requested, unexpected, build } = await setup(page, isMobile);
  await page.screenshot({ path: info.outputPath("voxel-settings.png"), scale: "css" });
  await build.evaluate((node: HTMLButtonElement) => { node.click(); node.click(); });
  await expect(button("采用体素")).toBeEnabled();
  expect(requested).toEqual(["atlas"]);
  await expect(dialog.locator(".pf-voxel-downloads")).toHaveCount(0);
  await expect(button("编辑体素切片")).toHaveCount(0);
  const preview = dialog.getByRole("group", { name: "体素预览" });
  for (let yaw = 0; yaw < 360; yaw += 45) {
    await expect(preview.getByRole("img")).toHaveAttribute("alt", new RegExp(" · " + yaw + "°$"));
    await button("下一个方向").click();
  }
  await button("下一个方向").click();
  await preview.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("voxel-candidate.png"), scale: "css" });
  await button("重置视角").click();
  await expect(preview).toContainText("正面 · 0°");
  await button("3D 模型").click();
  await expect(preview.locator('canvas[tabindex="0"],p[role="status"]')).toBeVisible({ timeout: 15000 });
  await button("八向图").click();
  expect(actions).toEqual(["create"]);
  await button("采用体素").click();
  const files = dialog.getByRole("group", { name: "体素文件" });
  await expect(files).toHaveAttribute("data-revision", "rev_model1");
  const download = page.waitForEvent("download");
  await files.getByRole("button", {name: "源文件 VOX"}).click();
  expect((await download).suggestedFilename()).toBe("rev_model1-model.vox");
  await button("编辑体素切片").click();
  await expect(dialog.getByLabel("切片画板")).toBeVisible();
  const edit = button("预览修改");
  await edit.scrollIntoViewIfNeeded();
  await expect(edit).toBeInViewport();
  const hint = await dialog.locator(".vx-edit small").boundingBox();
  expect((await edit.boundingBox())!.y).toBeGreaterThanOrEqual(hint!.y + hint!.height);
  await page.screenshot({ path: info.outputPath("voxel-slice.png"), scale: "css" });
  await page.keyboard.press("Escape");
  await button("关闭").click();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(files).toHaveAttribute("data-revision", "rev_model1");
  expect(actions).toEqual(["create", "adopt"]);
  expect(unexpected).toEqual([]);
});

test("R02 能力关闭时隐藏入口，候选损坏禁止采用但可放弃", async ({page, isMobile}, info) => {
  test.slow();
  const { dialog, button, actions, requested, unexpected, build } = await setup(page, isMobile, true);
  await page.screenshot({ path: info.outputPath("voxel-en-light.png"), scale: "css" });
  await build.click();
  await expect(dialog.getByRole("alert")).toContainText("Couldn’t load the 8 views.");
  await button("Retry 8 views").click();
  await expect(dialog.getByRole("alert")).toContainText("Couldn’t load the 8 views.");
  expect(requested).toEqual(["atlas", "atlas"]);
  await expect(button("Approve voxel")).toBeDisabled();
  await button("Discard candidate").click();
  await expect(build).toBeDisabled();
  expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  expect(actions).toEqual(["create", "discard"]);
  expect(unexpected).toEqual([]);
});

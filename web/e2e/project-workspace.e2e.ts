import { expect, test } from "@playwright/test";
import { defaultStyle } from "../../src/domain/style-presets";
import type { EditPlan, Revision, Variant } from "../app/project-workspace/types";
import { fixtureSummary, mockStudioApi, plan, recentProject } from "./studio-fixture";

test("六个项目页面拥有独立地址、选中状态、旧链接映射与响应式正文", async ({ page }, info) => {
  await mockStudioApi(page);
  const root = "/studio/projects/" + recentProject.id;
  await page.route("**/style/sty_browser", route => route.fulfill({ json: { style: {
    id: "sty_browser", number: 1, payload: defaultStyle(), payloadDigest: "a".repeat(64), createdAt: recentProject.lastActivityAt,
  } } }));
  const tabs = [
    ["概览", "overview", recentProject.name],
    ["范围", "scope", "产出范围"],
    ["风格", "style", "风格与依赖"],
    ["生产", "production", "生产流水线"],
    ["验收", "review", "预览与验收"],
    ["交付", "delivery", "项目交付"],
  ];
  await page.goto("/studio?project=" + recentProject.id);
  const navigation = page.getByRole("navigation", { name: "项目导航" });
  for (const [label, route, heading] of tabs) {
    const tab = navigation.getByRole("link", { name: label, exact: true });
    await tab.click();
    await expect(page).toHaveURL(new RegExp(root + "/" + route + "$"));
    await expect(tab).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
    const location = page.getByRole("navigation", { name: "当前位置" });
    await expect(location.getByText(recentProject.name)).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    if (route === "style") await expect(page.getByText("示例美术参考 · 溪谷光照与材质")).toBeVisible();
    await page.screenshot({ path: info.outputPath(route + ".png"), fullPage: true });
  }
  await page.reload();
  await expect(navigation.getByRole("link", { name: "交付" })).toHaveAttribute("aria-current", "page");
  const workspaceSearch = page.getByRole("searchbox", { name: "搜索项目或模板…" });
  await workspaceSearch.focus();
  await expect(workspaceSearch).toBeFocused();
  await expect.poll(() => workspaceSearch.evaluate(element => element.getBoundingClientRect().width)).toBeGreaterThan(150);
  await workspaceSearch.blur();
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(root + "/review$"));
  for (const [hash, destination] of [["plan", "scope"], ["run-history", "production"], ["quality", "review#quality"], ["results", "review"], ["download", "delivery"]]) {
    await page.goto("/studio?project=" + recentProject.id + "#" + hash);
    await expect(page).toHaveURL(new RegExp(root + "/" + destination + "$"));
  }
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.getByRole("navigation", { name: "Project navigation" }).getByRole("link", { name: "Delivery" })).toHaveAttribute("aria-current", "page");
});

test("验收台预览帧、提交修改计划并采用对比中的修订", async ({ page, isMobile }) => {
  await mockStudioApi(page);
  const root = "/studio/projects/" + recentProject.id;
  const api = "/api/v1/projects/" + recentProject.id;
  const hash = "a".repeat(64);
  const original: Revision = {
    id: "rev_original", assetId: "ast_review", number: 1, predecessorId: null, status: "approved", technicalReport: null,
    files: [{ id: "fil_original", fileKey: "prop", mime: "image/png", metadata: {}, sha256: hash }],
  };
  const candidate: Revision = {
    ...original, id: "rev_candidate", number: 2, predecessorId: original.id, status: "candidate",
    files: [{ ...original.files[0], id: "fil_candidate" }],
    technicalReport: { workspaceEdit: { machinePassed: true, changedPixels: 12, strategy: "recolor" } },
  };
  const variant: Variant = {
    id: "fire:release", planId: "apn_review", status: "passed", error: null, originalRevisionId: original.id, automatic: false,
    hasCandidate: false, runId: null, slot: { ...plan.slots[0],
      spec: { ...plan.slots[0].spec, name: "火焰螺旋", profile: "effect", form: "clip", production: "skill-effect" } },
    artifact: { assetId: original.assetId, revisionId: original.id, fileId: original.files[0].id, sha256: hash, bytes: 120, width: 32, height: 16,
      title: "火焰螺旋", preview: { kind: "animation", playback: "once", frames: [
        { name: "first", rect: [0, 0, 16, 16], durationMs: 40 }, { name: "second", rect: [16, 0, 16, 16], durationMs: 60 },
      ] } },
  };
  let edit: EditPlan | null = null;
  await page.route("**" + api + "/generation/workspace-summary?*", route => route.fulfill({
    json: fixtureSummary(recentProject, { variants: [variant], totals: { planned: 1, generated: 1, passed: 1, pending: 0, failed: 0 } }),
  }));
  const asset = api + "/assets/" + original.assetId;
  await page.route("**" + asset + "/revisions", route => route.fulfill({ json: { revisions: [original, ...(edit?.candidate ? [edit.candidate] : [])] } }));
  await page.route("**" + asset + "/revision-plans", route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { plans: edit ? [edit] : [] } });
    expect(route.request().postDataJSON()).toMatchObject({ instruction: "把火焰改成蓝色", frames: [1, 2], sourceRevisionId: original.id });
    edit = { id: "edit_preview", digest: hash, sourceRevisionId: original.id, state: "draft", jobId: null, candidate: null, error: null,
      snapshot: { instruction: "把火焰改成蓝色", protect: "", frameCount: 2, modelRuns: 1, dependencyIds: [], allowedColors: null } };
    return route.fulfill({ json: edit });
  });
  await page.route("**" + asset + "/revision-plans/edit_preview/confirm", route => {
    edit = { ...edit!, state: "succeeded", candidate };
    return route.fulfill({ json: edit });
  });
  await page.route("**" + asset + "/reviews", route => {
    expect(route.request().postDataJSON()).toMatchObject({ decision: "approve", revisionId: candidate.id, expectedActiveRevisionId: original.id });
    const adopted = { ...candidate, status: "approved" as const };
    edit = { ...edit!, candidate: adopted };
    return route.fulfill({ json: { revision: adopted, affectedDependents: [] } });
  });
  await page.route("**" + api + "/media/fil_*", route => route.fulfill({
    contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"),
  }));
  await page.goto(root + "/review");
  const frame = page.getByRole("button", { name: "帧 2", exact: true });
  await frame.click();
  await expect(frame).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("slider", { name: "帧", exact: true })).toHaveAttribute("aria-valuetext", "2 / 2");
  await page.getByRole("textbox", { name: "修改要求" }).fill("把火焰改成蓝色");
  await page.getByRole("button", { name: "交给 Agent 修改" }).click();
  await page.getByRole("button", { name: "确认生成候选" }).click();
  const comparison = page.getByRole("heading", { name: "修订对比" });
  await expect(comparison).toBeVisible();
  if (isMobile) await page.getByRole("button", { name: "查看候选" }).click();
  await expect(page.getByRole("img", { name: "Agent 候选" })).toBeVisible();
  await page.getByRole("button", { name: "采用候选" }).click();
  const delivery = page.getByRole("link", { name: "交付采用的修订" });
  await expect(delivery).toHaveAttribute("href", /revisionId=rev_candidate/);
});

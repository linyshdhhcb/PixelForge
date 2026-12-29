import { expect, test } from "@playwright/test";
import { encode } from "fast-png";
import { brief, createdProjectId, fixtureSummary, mockStudioApi, plan, recentProject } from "./studio-fixture";

test("首页一次提交，规划时刷新不重复生产，自动预览、下载和对话修改", async ({ page }, info) => {
  const creation = { ready: false };
  await mockStudioApi(page, creation);
  const calls: string[] = [];
  page.on("request", request => {
    if (request.method() === "POST") calls.push(new URL(request.url()).pathname.split("/").pop()!);
  });
  await page.route("**/media/file_closed/download?format=png*", route => route.fulfill({
    body: Buffer.from(encode({ width: 16, height: 16, channels: 3, data: new Uint8Array(768).fill(128) })),
    contentType: "image/png",
  }));
  await page.goto("/");
  await page.getByRole("textbox", { name: "描述你的游戏素材需求" }).fill(brief);
  await expect(page.getByRole("textbox", { name: "描述你的游戏素材需求" })).toHaveValue(brief);
  await page.screenshot({ path: test.info().outputPath("ux-01-create.png"), scale: "css" });
  await page.getByRole("button", { name: "创建项目" }).click();
  await expect(page.getByText("正在为你制作素材")).toBeVisible();
  await expect(page.getByRole("button", { name: /预检范围|确认范围并生成/ })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "项目导航" })).toHaveCount(0);
  await info.attach("后台自动创作", { body: await page.screenshot(), contentType: "image/png" });
  await page.reload();
  await expect(page.getByText("正在为你制作素材")).toBeVisible();
  creation.ready = true;
  await expect(page).toHaveURL(/production\?batchId=bat_browserchest&view=canvas$/);
  await expect(page.locator(".pf-studio-lab")).toBeVisible();
  await expect(page.locator(".ws-hero")).toBeInViewport();
  // Also exercise the historical direct-download and free-text revision controls.
  await page.goto(page.url()+"&workbench=classic");
  const image = page.getByRole("img", { name: "铜边宝箱 · 关闭状态" });
  await expect(image).toHaveAttribute("src", /media\/file_closed$/);
  await expect(image).toBeInViewport();
  await expect(page.getByRole("button", { name: "下载图片" })).toBeInViewport();
  await info.attach("画布交付", { body: await page.screenshot(), contentType: "image/png" });
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "下载图片" }).click()]);
  expect(await file.failure()).toBeNull();
  expect(file.suggestedFilename()).toMatch(/^铜边宝箱.*-v_closed\.png$/);
  expect(calls).toEqual(["launch"]);
  await expect(page.getByRole("navigation", { name: "项目导航" })).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  const prompt = page.getByRole("textbox", { name: "工作台提示词" });
  await expect(page.getByText("修改 · 铜边宝箱", { exact: true })).toBeVisible();
  await page.route("**/release/intake", route => {
    expect(route.request().headers()["idempotency-key"]).toBeTruthy();
    expect(route.request().postDataJSON()).toMatchObject({ prompt: "改成银边", autoGenerate: true, targetKey: "chest", previousPlanId: "plan_browserchest" });
    return route.fulfill({ status: 202, json: { creationId: "job_revision" } });
  });
  await page.route("**/jobs/job_revision", route => route.fulfill({ json: { job: {
    state: "running", request: { type: "workspace-creation/1", brief: { prompt: "改成银边" } },
  } } }));
  await prompt.fill("改成银边");
  await prompt.press("Enter");
  await expect(page).toHaveURL(/scope\?creationId=job_revision/);
  await expect(page.getByText("正在为你制作素材")).toBeVisible();
  expect(calls).toEqual(["launch", "intake"]);
});

test("引擎探测期间按回车，保留本次提交并按探测结果仅启动一次", async ({ page }) => {
  await mockStudioApi(page, { ready: false });
  const release = Promise.withResolvers<void>();
  const launches: unknown[] = [];
  await page.route("**/generation/pixel-engines", async route => {
    await release.promise;
    return route.fulfill({ json: { aseprite: { available: true } } });
  });
  page.on("request", request => {
    if (request.url().endsWith("/projects/launch")) launches.push(request.postDataJSON());
  });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const prompt = page.getByRole("textbox", { name: "描述你的游戏素材需求" });
  try {
    await prompt.fill(brief);
    await prompt.press("Enter");
    await expect(prompt).toBeDisabled();
    expect(launches).toHaveLength(0);
  } finally { release.resolve(); }
  await expect(page.getByText("正在为你制作素材")).toBeVisible();
  expect(launches).toEqual([expect.objectContaining({ pixelEnginePreference: "aseprite", autoGenerate: true })]);
});

test("受阻原因、换尺寸草稿、撤销、回车直接重新生成", async ({ page }, info) => {
  await mockStudioApi(page);
  const requests: string[] = [];
  let replanned = false;
  const base = "**/projects/" + createdProjectId + "/generation";
  const prompt = "制作一个铜边宝箱";
  await page.route(base + "/workspace-summary**", route => {
    const first = plan.slots[0]!;
    const slot = replanned ? { ...first, spec: { ...first.spec, size: 32 } }
      : { ...first, engine: null, requestedPixelEngine: "aseprite" as const, blockedBy: ["capability_unavailable" as const] };
    const latest = { planId: replanned ? "apn_new" : "apn_old", prompt, model: null, plan: { ...plan, slots: [slot] } };
    return route.fulfill({ json: fixtureSummary({ ...recentProject, id: createdProjectId }, { latest }) });
  });
  page.on("request", request => {
    if (request.method() === "POST") requests.push(new URL(request.url()).pathname);
  });
  await page.route("**/release/intake", route => {
    expect(route.request().postDataJSON()).toMatchObject({ prompt: expect.stringContaining("32 × 32"), previousPlanId: "apn_old" });
    replanned = true;
    return route.fulfill({ status: 202, json: { creationId: "job_changed" } });
  });
  await page.route("**/jobs/job_changed", route => route.fulfill({ json: { job: {
    request: { type: "workspace-creation/1", brief: { prompt } }, state: "succeeded", result: { batchId: "bat_new", planId: "apn_new" },
  } } }));
  await page.goto("/studio/projects/" + createdProjectId + "/scope");
  const warning = page.getByRole("main").getByRole("alert");
  await expect(warning).toContainText("不支持 16 px");
  await expect(page.getByRole("button", { name: "预检范围" })).toHaveCount(0);
  const field = page.getByRole("textbox", { name: "调整需求" });
  await page.getByRole("button", { name: "改为 64 px" }).click();
  await expect(field).toHaveValue(/64 × 64/);
  await page.getByRole("button", { name: "撤销修改" }).click();
  await expect(field).toHaveValue(prompt);
  await page.getByRole("button", { name: "改为 32 px" }).click();
  await field.press("Shift+Enter");
  await field.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  expect(requests).toHaveLength(0);
  await info.attach("调整受阻规格", { body: await page.screenshot(), contentType: "image/png" });
  await field.press("Enter");
  await expect(page).toHaveURL(/production\?batchId=bat_new&view=canvas/);
  await expect(page.getByRole("button", { name: "预检范围" })).toHaveCount(0);
  await expect(warning).toHaveCount(0);
  expect(requests).toHaveLength(1);
});

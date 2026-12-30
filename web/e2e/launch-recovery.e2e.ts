import { expect, test } from "@playwright/test";
import { createdProjectId, mockStudioApi } from "./studio-fixture";

const receipt = "**/api/v1/projects/launch-receipt";
const launch = "**/api/v1/projects/launch";
const text = "一盏蓝灯，铜底座和鱼纹";

test("回执丢失后刷新只读核对原任务，不再生成", async ({ page }) => {
  await mockStudioApi(page, { ready: false });
  const writes: string[] = [];
  const lookups: string[] = [];
  await page.route(launch, route => {
    writes.push(route.request().headers()["idempotency-key"]!);
    return route.abort();
  });
  await page.route(receipt, route => {
    expect(route.request().method()).toBe("GET");
    lookups.push(route.request().headers()["idempotency-key"]!);
    return route.fulfill({ json: { projectId: createdProjectId, creationId: "job_creation" } });
  });
  await page.goto("/");
  const box = page.getByLabel("描述你的游戏素材需求");
  await box.fill(text);
  await box.press("Enter");
  await expect(page.getByRole("alert").filter({ hasText: "提交未确认" })).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(/scope\?creationId=job_creation$/);
  await expect(page.getByText("正在为你制作素材")).toBeVisible();
  await page.goto("/");
  await expect(box).toBeEnabled();
  await expect(box).toHaveValue("");
  expect(writes).toHaveLength(1);
  expect(lookups).toEqual(writes);
});

test("查询还未收到回执时仅显式重试原编号，其他需求独立提交", async ({ page }) => {
  await mockStudioApi(page);
  const writes: string[] = [];
  await page.route(launch, route => {
    writes.push(route.request().headers()["idempotency-key"]!);
    return route.abort();
  });
  await page.route(receipt, route => route.fulfill({ status: 404, json: { code: "not_found" } }));
  await page.goto("/");
  const box = page.getByLabel("描述你的游戏素材需求");
  await box.fill(text);
  await box.press("Enter");
  await expect(page.locator(".pf-brief-status[role=alert]")).toBeVisible();
  await page.reload();
  await expect(box).toHaveValue(text);
  await expect(box).toBeEnabled();
  expect(writes).toHaveLength(1);
  for (const input of [text, "蓝色背包", text]) {
    await box.fill(input);
    await box.press("Enter");
    await expect(page.locator(".pf-brief-status[role=alert]")).toBeVisible();
  }
  expect(writes).toHaveLength(4);
  expect(writes[0]).toBe(writes[1]);
  expect(writes[0]).not.toBe(writes[2]);
  expect(writes[0]).toBe(writes[3]);
});

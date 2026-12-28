import { expect, test } from "@playwright/test";
import { mockStudioApi } from "./studio-fixture";

test("创建红色道具时网络中断，保留输入且不自动追加生成", async ({page}, info) => {
  await mockStudioApi(page, { ready: false });
  const text = "一个红色旅行箱，正面金色搭扣";
  const writes: string[] = [];
  await page.route("**/api/v1/projects/launch", async route => {
    writes.push(route.request().postDataJSON().brief.prompt);
    await route.abort("failed");
  });
  await page.goto("/");
  const prompt = page.getByRole("textbox", {name:"描述你的游戏素材需求"});
  await prompt.fill(text);
  await prompt.press("Enter");
  await expect(page.locator(".pf-brief-status[role=alert]")).toBeVisible();
  await expect(prompt).toBeEnabled();
  await expect(prompt).toHaveValue(text);
  await page.screenshot({path:info.outputPath("ux-disconnect.png"),scale:"css"});
  expect(writes).toEqual([text]);
});

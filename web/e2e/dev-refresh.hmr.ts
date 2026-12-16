import { expect, test } from "@playwright/test";
import { mockStudioApi, recentProject } from "./studio-fixture";

test("开发服务器连接热更新并编译其他路由时，首页不重载且保留输入", async ({ page, request }) => {
  await mockStudioApi(page);
  let documents = 0;
  page.on("request", resource => {
    if (resource.isNavigationRequest() && resource.frame() === page.mainFrame()) documents++;
  });
  const connected = page.waitForEvent("websocket", socket => new URL(socket.url()).pathname === "/_next/hmr");
  await page.goto("/");
  await connected;
  await expect(page.getByRole("link", { name: new RegExp(recentProject.name) })).toBeVisible();
  const editor = page.getByRole("textbox", { name: "描述你的游戏素材需求" });
  const draft = "一盏挂在竹林深处的琉璃灯";
  await editor.fill(draft);
  const origin = await page.evaluate(() => performance.timeOrigin);

  // 让开发服务器编译其他路由，首页保持打开。草稿本身能恢复，单独检查文本会漏掉整页重载。
  for (const route of ["/studio", "/library"]) {
    expect((await request.get(route)).status()).toBe(200);
  }
  await page.evaluate(() => new Promise<void>(resolve => setTimeout(resolve, 3000)));
  expect(documents).toBe(1);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(origin);
  await expect(editor).toHaveValue(draft);
});

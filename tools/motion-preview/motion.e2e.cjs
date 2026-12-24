const { test, expect } = require("node:module").createRequire(require.resolve("../../web/package.json"))("@playwright/test");
const { resolve } = require("node:path");
const { pathToFileURL } = require("node:url");

test("offline movement, release, anchors, stepping and reset", async ({ page, isMobile }, info) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(pathToFileURL(resolve(__dirname, "../../artifacts/qa/motion-preview.html")).href);
  const output = page.locator("output");
  await expect(output).toContainText("待机　S");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath("stage.png"), fullPage: true });
  await page.locator("#anchor").click();
  await expect(page.locator("#anchor")).toHaveAttribute("aria-pressed", "true");
  for (const [key,dir] of [["w","N"],["a","W"],["s","S"],["d","E"]]) {
    await page.keyboard.down(key);
    await expect(output).toContainText("行走　" + dir);
    await page.keyboard.up(key);
    await expect(output).toContainText("待机　" + dir);
  }
  await page.locator("#reset").click();
  await page.locator("#pause").click();
  await page.locator("#step").click();
  await expect(output).toContainText("帧 2/4");
  if (isMobile) await page.locator("#reset").tap();
  const left = page.locator("[data-key=a]");
  const box = await left.boundingBox();
  await page.mouse.move(box.x + 8, box.y + 8);
  await page.mouse.down();
  await expect(output).toContainText("行走　W");
  await expect(output).not.toContainText("166, 107");
  await page.mouse.up();
  await expect(output).toContainText("待机　W");
  await expect(output).not.toContainText("166, 107");
  await page.locator("#reset").click();
  await expect(output).toContainText("166, 107");
  expect(errors).toEqual([]);
});

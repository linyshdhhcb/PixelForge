import path from "node:path";
import { createServer } from "node:http";
import fs from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
const { chromium, webkit } = createRequire(path.resolve("web/package.json"))("@playwright/test");
const dir = path.resolve("artifacts/qa/asset-quality/12");
const server = createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (!/^\/(?:docs\/release\/(?:media\/)?[\w.-]+|starter\/godot\.zip)$/.test(url.pathname)) {
    res.writeHead(404).end();
    return;
  }
  const data = fs.readFileSync("." + url.pathname);
  const type = {
    ".html": "text/html",
    ".png": "image/png",
    ".js": "text/javascript",
    ".gif": "image/gif",
    ".zip": "application/zip",
  }[path.extname(url.pathname)];
  res.writeHead(200, { "Content-Type": type }).end(data);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = "http://127.0.0.1:" + server.address().port;
try {
  for (const [engine, width, height] of [
    [chromium, 1360, 900],
    [webkit, 390, 844],
  ]) {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage({ viewport: { width, height }, offline: true });
      const errors = [];
      page.on("request", (r) => {
        if (!r.url().startsWith("file:") && !r.url().startsWith(origin + "/")) errors.push("external");
      });
      page.on("pageerror", () => errors.push("script"));
      for (const [name, file] of [
        ["offline", "docs/release/index.html"],
        ["local", path.join(dir, "demo/index.html")],
      ]) {
        await page.goto(pathToFileURL(path.resolve(file)).href);
        if (name === "offline") {
          await page.waitForFunction(() => document.querySelector("#loop").naturalWidth === 64, {}, { timeout: 6000 });
          const frame = () => page.evaluate(() => document.querySelector("canvas").dataset.frame);
          const first = await frame();
          await page.waitForFunction((start) => document.querySelector("canvas").dataset.frame !== start, first);
          await page.getByRole("button", { name: "Stop animation" }).click();
          assert.equal(await page.locator("#loop").isVisible(), false);
          await page.getByRole("button", { name: "Play animation" }).click();
          await page.context().setOffline(false);
          await page.goto(origin + "/docs/release/index.html");
          for (const a of await page.locator("a[download]").all()) {
            const [download] = await Promise.all([page.waitForEvent("download", { timeout: 5000 }), a.click()]);
            const original = fs.readFileSync(path.resolve(path.dirname(file), await a.getAttribute("href")));
            assert(fs.readFileSync(await download.path()).equals(original));
          }
          await page.context().setOffline(true);
        }
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await page.evaluate(() =>
          Promise.all(
            Array.from(document.images, (i) => {
              i.loading = "eager";
              return i.decode();
            }),
          ),
        );
        await page.screenshot({ path: path.join(dir, name + "-" + width + ".png"), fullPage: name === "local" });
        assert.deepEqual(errors, []);
        console.log(name, width, "OK");
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  server.close();
}

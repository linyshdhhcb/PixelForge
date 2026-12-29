const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict"),
  crypto = require("node:crypto");
const root = path.resolve("artifacts/qa/asset-quality/11"),
  { chromium, webkit } = require(path.resolve("web/node_modules/@playwright/test"));
const url = "http://127.0.0.1:34382",
  sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
async function run(mobile) {
  const browser = await (mobile ? webkit : chromium).launch();
  const page = await browser.newPage({
    locale: "zh-CN",
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    isMobile: mobile,
    hasTouch: mobile,
  });
  const tag = mobile ? "mobile" : "desktop",
    base = path.join(root, tag),
    shot = (label) => page.screenshot({ path: base + "-" + label + ".png", animations: "disabled" });
  const audit = { writes: [], errors: [], external: [] };
  page.setDefaultTimeout(20000);
  page.on("console", (m) => {
    if (m.type() === "error") console.log("console", m.text().slice(-110));
  });
  page.on("pageerror", (e) => audit.errors.push(e.message.slice(0, 95)));
  await page.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (![url, "blob:", "data:"].includes(u.origin) && !["blob:", "data:"].includes(u.protocol)) {
      audit.external.push(u.hostname);
      return route.abort();
    }
    if (!["GET", "HEAD"].includes(route.request().method()) && u.pathname.includes("/api/"))
      audit.writes.push(u.pathname);
    return route.continue();
  });
  async function grab(locator, ext) {
    const [dl] = await Promise.all([page.waitForEvent("download"), locator.click()]);
    await dl.saveAs(base + "-" + ext);
    const raw = fs.readFileSync(base + "-" + ext);
    assert(raw.length > 150);
    audit[ext] = sha(raw);
    return raw;
  }
  const fit = async () =>
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "overflow");
  try {
    const now = Date.now();
    await page.goto(url + "/", { waitUntil: "domcontentloaded" });
    await page.locator(".pf-starter-link").waitFor();
    audit.homeMs = Date.now() - now;
    await fit();
    await shot("home");
    await page.locator(".pf-starter-link").scrollIntoViewIfNeeded();
    await shot("entry");
    const start = Date.now();
    await page.locator(".pf-starter-link").click();
    await page.locator("canvas[data-ready=true]").waitFor();
    audit.sceneMs = Date.now() - start;
    await fit();
    await shot("scene");
    await page.locator(".pf-language-select").selectOption("en");
    await page.getByText("Download Godot 4.3 project").waitFor();
    await fit();
    await shot("english");
    await page.locator(".pf-language-select").selectOption("zh-CN");
    await page.locator('html[lang="zh-CN"]').waitFor();
    await page.locator("canvas").focus();
    await page.keyboard.down("ArrowUp");
    await page.waitForTimeout(540);
    await page.keyboard.up("ArrowUp");
    const cast = page.getByRole("button", { name: "施法", exact: true });
    if (mobile) await cast.tap();
    else await cast.click();
    await page.getByRole("button", { name: "暂停", exact: true }).click();
    await page.getByRole("button", { name: "继续", exact: true }).click();
    const game = await grab(page.locator("a[href$='/godot']"), "godot.zip");
    assert.equal(sha(game), sha(fs.readFileSync("starter/godot.zip")));
    await page.locator(".pf-demo-item").first().click();
    await page.waitForURL(/\/library\?project=/);
    await page.locator(".pf-recipe summary").click();
    await page.locator(".pf-recipe-colors").waitFor();
    await page.locator(".pf-recipe").scrollIntoViewIfNeeded();
    await fit();
    await shot("recipe");
    await grab(page.locator(".pf-recipe a[download]"), "recipe.zip");
    const formats = page.locator(".pf-library-downloads .pf-detail-formats").first();
    await formats.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
    await formats.locator("input[value=gif]").check();
    assert.equal((await grab(formats.locator("button[type=submit]"), "chime.gif")).subarray(0, 3).toString(), "GIF");
    await page.locator(".pf-recipe button.pf-remix").click();
    const text = page.locator(".pf-brief textarea");
    await page.locator("a[href^='/settings?from=']").waitFor();
    const original = await text.inputValue();
    assert(original.includes("A0352 传送门旋转"));
    await text.fill(original + " 修改配色");
    await page.locator("a[href^='/settings?from=']").click();
    await page.getByText("返回配方草稿").click();
    await page.getByText("取消草稿").waitFor();
    assert.equal(await text.inputValue(), original + " 修改配色");
    await shot("draft");
    await page.getByText("取消草稿").click();
    await page.getByText("取消草稿").waitFor({ state: "hidden" });
    assert.equal(audit.writes.length, 2);
    assert(audit.writes.every((s) => s.includes("/recipes/draft")));
    await page.goto(url + "/library");
    await page.waitForFunction(() =>
      document.getAnimations().some((a) => a.effect?.target?.tagName === "IMG" && a.playState === "running"),
    );
    await shot("library");
    await page.goto(url + "/");
    await page
      .locator(".pf-starter-row input[type=file]")
      .setInputFiles({ name: "bad.zip", mimeType: "application/zip", buffer: Buffer.from("no") });
    await page.locator(".pf-starter-row [role=alert]").waitFor();
    await shot("error");
    await page.locator(".pf-starter-row input[type=file]").setInputFiles(base + "-recipe.zip");
    await page.waitForURL(/library\?project=/);
    assert.equal(audit.errors.length, 0);
    assert.equal(audit.external.length, 0);
    await fit();
    console.log(tag, audit.homeMs, audit.sceneMs, "ok");
  } catch (e) {
    await shot("failure").catch(() => {});
    console.log(page.url(), (await page.locator("body").innerText()).slice(-240), audit.errors);
    throw e;
  } finally {
    fs.writeFileSync(base + ".json", JSON.stringify(audit, null, 2));
    await browser.close();
  }
}
(async () => {
  for (const mobile of [false, true]) await run(mobile);
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

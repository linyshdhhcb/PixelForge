// Browser probe for the offline evidence. No services, credentials or live project.
const { chromium, webkit } = require("../../../web/node_modules/@playwright/test");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const assert = require("node:assert/strict");
const [name, reviewer, engine] = process.argv.slice(2);
assert([name, reviewer].every((v) => /^[a-zA-Z0-9_-]{2,64}$/.test(v)));
const root = path.resolve(__dirname, "../../../artifacts/qa/asset-quality", name.startsWith("roster-") ? "07" : name.startsWith("style-") ? "06" : name.startsWith("motion-") ? "03" : name.startsWith("compare-") ? "04" : "01", name);
assert.equal(fs.realpathSync(root), root);
const mobile = engine === "webkit";
assert(mobile || engine === "chromium");
const target = mobile ? webkit : chromium;
const read = (file) => JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
const order = read("order-" + reviewer + ".json");
(async () => {
  const browser = await target.launch({ headless: true });
  try {
    const page = await browser.newPage({
      offline: true,
      viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      hasTouch: mobile,
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.name));
    page.on("request", (r) => {
      if (/^https?:/.test(r.url())) errors.push("remote");
    });
    const press = async (locator) => (mobile ? locator.tap() : locator.click());
    const check = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const shot = async (kind) => page.screenshot({ path: path.join(root, engine + "-" + kind + ".png") });
    const report = name.startsWith("motion-") ? fs.readdirSync(root).find(file => /^report-[a-f0-9]{8}\.json$/.test(file) && read(file).table.length === order.pairs.length)?.replace(".json",".html") : "report.html";
    assert(report, "No report for this observation set");
    await page.goto(pathToFileURL(path.join(root, report)).href);
    await page.locator("canvas").first().waitFor();
    await check();
    await shot("report");
    if (await page.locator("details").count()) {
      await press(page.locator("summary").first());
      await check();
      await press(page.locator("summary").first());
    }
    const sequences = page.getByText(/^已核对独立交付的/);
    for (const trigger of await sequences.all()) {
      await press(trigger);
      const segments = trigger.locator("..").locator("details");
      assert.equal(await segments.count(), 4);
      for (const segment of await segments.all()) {
        await press(segment.locator("summary"));
        await segment.locator("canvas").first().waitFor({ timeout: 5000 });
        await press(segment.getByText("下一帧", { exact: true }));
        await check();
        await press(segment.locator("summary"));
      }
      await press(trigger);
    }
    await press(page.locator("#hide"));
    assert.equal(await page.locator(".detail:visible").count(), 0);
    await press(page.locator("#bg"));
    assert.equal(await page.locator("body.light").count(), 1);
    await press(page.locator("#bg"));
    await press(page.locator("#hide"));
    const motion = page
      .locator("article")
      .filter({ has: page.getByText("下一帧", { exact: true }) })
      .first();
    const next = motion.getByText("下一帧", { exact: true });
    await press(next);
    const after = await motion.locator(".tools span").textContent();
    await press(motion.getByText("上一帧", { exact: true }));
    assert.notEqual(await motion.locator(".tools span").textContent(), after);
    if (!mobile) {
      await next.focus();
      await page.keyboard.press("Enter");
    }
    await shot("stepped");
    await page.goto(pathToFileURL(path.join(root, "blind-" + reviewer + ".html")).href);
    await page.locator("canvas").first().waitFor();
    assert.equal(await page.locator("article").count(), order.pairs.length);
    const evidence = await page.evaluate(async () => {
      const traces = [];
      // Read the displayed index on every paint, on the original (unaccelerated) clock.
      for (const [i, box] of Array.from(document.querySelectorAll("article")).entries()) {
        box.querySelector(".stage").scrollIntoView({ block: "center" });
        const button = box.querySelector(".tools button");
        const card = data.cards[i];
        if (!card.src || box.querySelectorAll("canvas").length !== 2) throw Error("frame_missing");
        const ms = card.frames.reduce((n, f) => n + f.durationMs, 0);
        const trace = { alias: card.alias, ms, times: [] };
        if (ms) {
          const status = box.querySelector(".tools span");
          const first = box.querySelector(".tools button:nth-child(3)");
          first.click();
          for (let j = 0; j < card.frames.length && parseInt(status.textContent) !== 1; j++) first.click();
          const rounds = card.playback === "loop" && data.reviewer?.startsWith("motion") ? 3 : 1;
          const start = performance.now();
          button.click();
          let previous;
          do {
            await new Promise(requestAnimationFrame);
            const index = parseInt(status.textContent) - 1;
            const now = Math.round(performance.now() - start);
            if (previous !== index) {
              trace.times.push([now, index]);
              previous = index;
            }
          } while (performance.now() - start < ms * rounds + 90);
          if (card.playback === "once" && button.textContent !== "重播") throw Error("did_not_stop");
          if (card.playback === "loop" && button.textContent !== "暂停") throw Error("did_not_loop");
          if (trace.times.length < 2) throw Error("no_motion");
          if (button.textContent === "暂停") button.click();
          trace.elapsed = Math.round(performance.now() - start);
        }
        traces.push(trace);
      }
      return traces;
    });
    await check();
    await shot("scrolled");
    // Validate exporting with synthetic UI data in memory only. No trial votes enter the archive.
    await page.evaluate(() => {
      for (const form of document.forms) {
        form.querySelector("input").value = "交互验证";
        form.querySelector("button").click();
        for (const select of form.querySelectorAll("select")) select.value = "1";
        Array.from(form.querySelectorAll("input")).at(-1).value = "界面测试，不计入评分";
      }
    });
    const download = page.waitForEvent("download", { timeout: 8000 });
    await press(page.locator("#export"));
    assert.equal((await download).suggestedFilename(), "scores-" + reviewer + ".json");
    assert.deepEqual(errors, []);
    const log = { engine, version: browser.version(), orderHash: order.orderHash, offline: true, traces: evidence };
    const targetFile = path.join(root, "playback-" + reviewer + ".json");
    if (!fs.existsSync(targetFile)) fs.writeFileSync(targetFile, JSON.stringify(log, null, 2));
    else fs.writeFileSync(path.join(root, "recheck-" + reviewer + ".json"), JSON.stringify(log, null, 2));
    console.log(engine, browser.version(), evidence.length, "offline", evidence.filter((e) => e.ms).length, "motions");
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

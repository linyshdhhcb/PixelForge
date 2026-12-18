const path = require("node:path"),
  fs = require("node:fs"),
  assert = require("node:assert/strict");
const repo = process.cwd();
const { chromium, webkit, expect } = require(path.join(repo, "web/node_modules/@playwright/test"));
const crypto = require("node:crypto");
const sharp = require(path.join(repo, "node_modules/sharp"));
const { spawn } = require("node:child_process");
const label = process.argv[2] ?? "motion-v1";
assert(/^motion-[a-z0-9-]+$/.test(label));

const root = path.join(repo, "artifacts/qa/asset-quality/03", label);
const api = "http://127.0.0.1:34127",
  web = "http://127.0.0.1:34128";
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const children = [];
function launch(exe, args, cwd) {
  const p = spawn(exe, args, {
    cwd,
    env: {
      ...process.env,
      PORT: "34127",
      PIXELFORGE_DATA_DIR: path.join(root, "local-data"),
      PIXELFORGE_LOG_DIR: path.join(root, "logs"),
      PIXELFORGE_TRIAL_MAX_PLANNER_SESSIONS: "20",
      PIXELFORGE_STARTER_DATA: "0",
      PIXELFORGE_DIRECTED_MOTION: "0",
      NEXT_TELEMETRY_DISABLED: "1",
      PIXELFORGE_E2E: "1",
      PIXELFORGE_API_ORIGIN: api,
    },
    windowsHide: true,
    stdio: "ignore",
  });
  children.push(p);
  return p;
}
async function main() {
  for (const port of [34127, 34128]) {
    const server = require("node:net").createServer();
    await new Promise((resolve, reject) =>
      server.on("error", reject).listen(port, "127.0.0.1", () => server.close(resolve)),
    );
  }
  launch("bun", ["src/server/main.ts"], repo);

  launch(
    process.execPath,
    ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", "34128"],
    path.join(repo, "web"),
  );
  for (let i = 0; i < 60; i++) {
    if (
      await fetch(web + "/api/v1/health")
        .then((r) => r.ok)
        .catch(() => false)
    )
      break;
    await delay(500);
  }
  assert(children.every((c) => c.exitCode === null));
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "run.json"), "utf8"));
  for (const mobile of [false, true]) {
    const platform = mobile ? "webkit" : "chromium";
    const browser = await (mobile ? webkit : chromium).launch({ headless: true });
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      isMobile: mobile,
      hasTouch: mobile,
      locale: "zh-CN",
    });
    const press = async (locator) => (mobile ? locator.tap() : locator.click());
    const proof = [];
    const requested = process.argv.slice(3);
    try {
      for (const key of requested.length ? requested : Object.keys(manifest.units)) {
        assert(/^[AK][1-4]-(pixelbolt|aseprite|auto)$/.test(key));
        const result = JSON.parse(fs.readFileSync(path.join(root, key, "case.json"), "utf8"));
        const m = result.revisions.find((m) => m.stage === "sequence") ?? result.revisions[0];
        const address =
          web +
          "/library?" +
          new URLSearchParams({ project: manifest.units[key].projectId, asset: m.assetId, revision: m.revisionId });
        await page.goto(address);
        const btn = (name) => page.getByRole("button", { name, exact: true });
        const slider = page.getByRole("slider", { name: "帧", exact: true });
        await expect(slider).toBeVisible({ timeout: 12000 });
        const inspect = async () => slider.getAttribute("aria-valuetext");
        const play = btn("播放动画"),
          pause = btn("暂停动画");
        if (await pause.isVisible()) await press(pause);
        await press(btn("帧 1"));
        await expect(slider).toHaveAttribute("aria-valuetext", "1 / " + m.frames.length);
        await press(play);
        await expect.poll(inspect, { timeout: 6000 }).not.toBe("1 / " + m.frames.length);
        if (await pause.isVisible()) await press(pause);
        await press(btn("帧 1"));
        await press(btn("帧 2"));
        await expect(slider).toHaveAttribute("aria-valuetext", "2 / " + m.frames.length);
        await press(btn("帧 1"));
        await expect(slider).toHaveAttribute("aria-valuetext", "1 / " + m.frames.length);
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        const gif = page.getByRole("radio", { name: "GIF", exact: true });
        await gif.check();
        const [file] = await Promise.all([
          page.waitForEvent("download", { timeout: 10000 }),
          press(btn("下载 GIF 动画")),
        ]);
        const raw = fs.readFileSync(await file.path());
        const hash = crypto.createHash("sha256").update(raw).digest("hex");
        assert.equal(hash, m.files[m.stage + ".gif"].sha256);
        const meta = await sharp(raw, { animated: true }).metadata();
        assert.equal(meta.pages, m.frames.length);
        if (["K1-auto", "A1-pixelbolt", "K2-auto"].includes(key))
          await page.screenshot({ path: path.join(root, platform + "-" + key + ".png") });
        proof.push({ key, revisionId: m.revisionId, hash, frames: meta.pages });
        console.log(platform, key, m.stage, meta.pages);
      }
      fs.writeFileSync(
        path.join(root, platform + "-library" + (requested.length ? "-partial" : "") + ".json"),
        JSON.stringify(proof),
      );
    } catch (e) {
      console.log((await page.locator("body").innerText()).slice(0, 570));
      await page.screenshot({ path: path.join(root, platform + "-failure.png") });
      throw e;
    } finally {
      await browser.close();
    }
  }
}
main()
  .catch((e) => {
    console.error(e.message.slice(0, 460));
    process.exitCode = 1;
  })
  .finally(() => children.forEach((p) => p.kill()));

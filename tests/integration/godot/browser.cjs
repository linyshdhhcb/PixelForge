const path = require("node:path"),
  fs = require("node:fs"),
  assert = require("node:assert/strict"),
  { spawn } = require("node:child_process");
const repo = process.cwd(),
  { chromium, webkit } = require(path.join(repo, "web/node_modules/@playwright/test"));
const root = path.join(repo, "artifacts/qa/asset-quality/10");
const dir = root;

const src = JSON.parse(fs.readFileSync(path.join(root, "../07/main-2/run.json"), "utf8")).units.set;
const database = path.join(dir, "local-data");
const api = "http://127.0.0.1:34127",
  web = "http://127.0.0.1:34128";
const endpoint = "/api/v1/projects/" + src.projectId;
const url = web + "/studio/projects/" + src.projectId;
const kids = [];
function start(exe, args, cwd) {
  const env = {
    ...process.env,
    PORT: "34127",
    PIXELFORGE_DATA_DIR: database,
    PIXELFORGE_LOG_DIR: path.join(dir, "logs"),
    PIXELFORGE_TRIAL_MAX_PLANNER_SESSIONS: "1",
    PIXELFORGE_GODOT_SCENE: "1",
    PIXELFORGE_STARTER_DATA: "0",
    PIXELFORGE_E2E: "1",
    NEXT_TELEMETRY_DISABLED: "1",
    PIXELFORGE_CONVERSATION_EDITS: "1",
    PIXELFORGE_CHARACTER_IDENTITY: "0",
    PIXELFORGE_API_ORIGIN: api,
  };
  for (const k of Object.keys(env)) if (k.startsWith("OPENAI_")) delete env[k];
  const kid = spawn(exe, args, {
    env,
    cwd,
    windowsHide: true,
    stdio: args.includes("tests/integration/sets/worker.ts") ? "inherit" : "ignore",
  });
  kids.push(kid);
  return kid;
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function main() {
  for (const port of [34127, 34128])
    await new Promise((r, b) => {
      const s = require("node:net").createServer();
      s.on("error", b).listen(port, "127.0.0.1", () => s.close(r));
    });
  start("bun", ["src/server/main.ts"], repo);
  start("bun", ["tests/integration/godot/worker.ts"], repo);

  start(
    process.execPath,
    ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", "34128"],
    path.join(repo, "web"),
  );
  for (let n = 0; n < 60; n++) {
    if (
      await fetch(web + "/api/v1/health")
        .then((r) => r.ok)
        .catch(() => false)
    )
      break;
    await wait(500);
  }

  const reports = JSON.parse(fs.readFileSync(path.join(dir, process.argv[2] || "test1", "results.json")));
  for (const mobile of [false, true]) {
    const name = mobile ? "mobile" : "desktop",
      browser = await (mobile ? webkit : chromium).launch();
    const page = await browser.newPage({
      locale: "zh-CN",
      viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      isMobile: mobile,
      hasTouch: mobile,
      acceptDownloads: true,
    });
    const click = async (l) => (mobile ? l.tap() : l.click());
    const take = (tag) => page.screenshot({ path: path.join(dir, name + "-" + tag + ".png"), scale: "css" });
    const button = (label) => page.getByRole("button", { name: label, exact: true });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const deliveries = [];
    try {
      await page.goto(url + "/delivery?runId=" + src.jobId);
      await page.route(
        "**/exports/scene-preview",
        (r) =>
          r.fulfill({ status: 422, json: { code: "coverage_incomplete", details: { reason: "invalid_scene_file" } } }),
        { times: 1 },
      );
      await click(button("Godot 可运行工程"));
      await button("重新检查").waitFor();
      await take("blocked");
      await click(button("重新检查"));
      await button("打包 Godot 工程").waitFor();
      for (const r of reports) {
        const select = page.locator("#delivery-output select");
        if ((await select.inputValue()) !== r.setId) {
          const loaded = page.waitForResponse((resp) => resp.url().endsWith("/exports/scene-preview"));
          await select.selectOption(r.setId);
          await loaded;
        }
        const res = page.waitForResponse((resp) => resp.url().endsWith("/exports/scene"));
        await click(button("打包 Godot 工程"));
        const submission = await res;
        assert.equal(submission.status(), 202);
        const { export: job } = await submission.json();
        assert.equal(job.revisionIds.length, 25);
        assert.equal(job.profile, "godot-scene-v1");
        await page.waitForURL((u) => u.searchParams.get("exportId") === job.id);
        const link = page.locator("#package-status a[download]").first();
        await link.waitFor({ timeout: 17000 });
        await link.scrollIntoViewIfNeeded();
        await take(r.tag);
        const [download] = await Promise.all([page.waitForEvent("download"), click(link)]);
        const file = path.join(dir, name + "-" + r.tag + ".zip");
        await download.saveAs(file);
        const sum = require("node:crypto").createHash("sha256").update(fs.readFileSync(file)).digest("hex");
        const view = await (await fetch(api + endpoint + "/exports/" + job.id)).json();
        assert.equal(sum, view.export.zipSha256);
        deliveries.push({ tag: r.tag, job: job.jobId, id: job.id, sha: sum });
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await page.reload();
        await link.waitFor();
      }
      await click(page.getByText("EN", { exact: true }).first());
      await button("Build Godot project").waitFor();
      await take("english");
      await click(button("Portable assets"));
      await page.getByText("portable-v1 ZIP", { exact: true }).first().waitFor();
      assert.deepEqual(errors, []);
      fs.writeFileSync(path.join(dir, name + "-exports.json"), JSON.stringify(deliveries, null, 2));
      console.log(name, deliveries);
    } catch (e) {
      await take("unexpected");
      console.error((await page.locator("main").innerText()).slice(0, 520));
      throw e;
    } finally {
      await browser.close();
    }
  }
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => {
    for (const kid of kids) if (kid.exitCode === null) kid.kill();
  });

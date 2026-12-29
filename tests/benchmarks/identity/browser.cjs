const path = require("node:path"),
  fs = require("node:fs"),
  assert = require("node:assert/strict"),
  { spawn } = require("node:child_process");
const repo = process.cwd(),
  { chromium, webkit } = require(path.join(repo, "web/node_modules/@playwright/test"));
const root = path.join(repo, "artifacts/qa/asset-quality/07");
const run = process.argv[2] ?? "1";
assert(/^[1-9]\d?$/.test(run));
const dir = path.join(root, "ui-" + Date.now());
const src = JSON.parse(fs.readFileSync(path.join(root, "main-" + run + "/run.json"), "utf8")).units.set;
const database = path.join(dir, "local-data");
{
  const old = path.join(root, "main-" + run + "/local-data");
  fs.mkdirSync(database, { recursive: true });
  const db = new (require("node:sqlite").DatabaseSync)(path.join(old, "studio.sqlite"), { readOnly: true });
  try {
    db.prepare("VACUUM INTO ?").run(path.join(database, "studio.sqlite"));
  } finally {
    db.close();
  }
  fs.cpSync(path.join(old, "blobs"), path.join(database, "blobs"), { recursive: true });
  fs.copyFileSync(path.join(old, ".runtime-settings-key"), path.join(database, ".runtime-settings-key"));
}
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
    PIXELFORGE_STARTER_DATA: "0",
    PIXELFORGE_E2E: "1",
    NEXT_TELEMETRY_DISABLED: "1",
    PIXELFORGE_CONVERSATION_EDITS: "1",
    PIXELFORGE_CHARACTER_IDENTITY: "0",
    PIXELFORGE_API_ORIGIN: api,
  };
  for (const k of Object.keys(env)) if (k.startsWith("OPENAI_")) delete env[k];
  kids.push(spawn(exe, args, { env, cwd, windowsHide: true, stdio: "ignore" }));
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function main() {
  for (const port of [34127, 34128])
    await new Promise((r, b) => {
      const s = require("node:net").createServer();
      s.on("error", b).listen(port, "127.0.0.1", () => s.close(r));
    });
  start("bun", ["src/server/main.ts"], repo);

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
  assert(kids.every((k) => k.exitCode === null));

  console.log(path.basename(dir));
  const data = async (suffix = "") => {
    const res = await fetch(api + endpoint + suffix);
    assert(res.ok);
    return res.json();
  };
  const initial = (await data()).style;
  const errors = [];
  for (const mobile of [false, true]) {
    const browser = await (mobile ? webkit : chromium).launch({ headless: true });
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      locale: "zh-CN",
      hasTouch: mobile,
    });
    page.setDefaultTimeout(12000);
    page.on("pageerror", (e) => {
      const reason = {
        viewport: mobile ? "mobile" : "desktop",
        route: new URL(page.url()).pathname,
        name: e.name,
        message: e.message.slice(0, 280),
        stack: e.stack?.slice(0, 350),
      };
      console.error(reason);
      errors.push(reason);
    });
    const out = mobile ? "mobile" : "desktop";
    const shot = async (name) => page.screenshot({ path: path.join(dir, out + "-" + name + ".png"), scale: "css" });
    const fit = async () => assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const press = async (l) => (mobile ? l.tap() : l.click());
    const btn = (name) => page.getByRole("button", { name, exact: true });
    const pick = (zh, en) => (mobile ? en : zh);

    try {
      const approved = JSON.parse(fs.readFileSync(path.join(root, "main-" + run, "approved.json"), "utf8"));
      const agent = url + "/agent?runId=" + src.jobId;
      await page.goto(agent);
      const comparison = page.locator(".aw-turn");
      await comparison.waitFor();
      if (mobile) await page.locator(".pf-language-select").selectOption("en");
      const compare = (cn, en) => comparison.getByRole("button", { name: pick(cn, en), exact: true });
      await compare("行走", "Walk").waitFor();
      const ready = async () => {
        await comparison.scrollIntoViewIfNeeded();
        await comparison.locator("img").evaluateAll((imgs) => Promise.all(imgs.map((i) => i.decode())));
        await fit();
      };
      await ready();
      await shot("first");
      const history=page.locator(".aw-history").filter({hasText:pick("较早的生产事件","Earlier production events")}).first();
      await press(history.locator("summary"));
      await history.locator("li small").first().waitFor({state:"visible"});
      const recorded=await history.locator("li small").allTextContents();
      assert(recorded.some(name=>name.includes("潮坊信使")));
      fs.writeFileSync(path.join(dir,out+"-events.json"),JSON.stringify({count:recorded.length,distinctLabels:new Set(recorded).size}));
      await shot("events");
      await press(history.locator("summary"));
      await press(compare("行走", "Walk"));
      await compare("东 · 换装", "East · Outfit").waitFor();
      await ready();
      assert.equal(await comparison.locator("img").count(), 5);
      await press(compare("同步播放", "Play in sync"));
      const range = comparison.getByRole("slider");
      await page.waitForFunction(() => Number(document.querySelector(".aw-turn input")?.value) > 50);
      await press(compare("暂停对照", "Pause"));
      await range.press("End");
      await page.waitForFunction(() => document.querySelector(".aw-turn input")?.value === "1000");
      await shot("walk");
      for (const [cn, en, d] of [
        ["北", "North", "N"],
        ["西", "West", "W"],
        ["南", "South", "S"],
        ["东", "East", "E"],
        ["东 · 换装", "East · Outfit", "E"],
      ]) {
        const b = compare(cn, en);
        if (mobile) await press(b);
        else await b.press("Enter");
        await page.waitForFunction(
          (name) =>
            Array.from(document.querySelectorAll(".aw-turn-grid [aria-pressed=true]")).some(
              (e) => e.innerText.trim() === name,
            ),
          pick(cn, en),
        );
        const selected = approved.find(
          (v) => v.direction === d && v.action === "walk" && Boolean(v.costume) === (en === "East · Outfit"),
        );
        const id = new URL(page.url()).searchParams.get("slotId");
        assert(id && id.includes(selected.slot));
        assert.equal(await b.getAttribute("aria-pressed"), "true");
      }
      const active = new URL(page.url()).searchParams.get("slotId");
      const inspect = page.getByRole("link", { name: pick("修订当前变体", "Revise this variant"), exact: true });
      await press(inspect);
      await page.locator(".pw-review-editor").waitFor();
      assert.equal(new URL(page.url()).searchParams.get("slotId"), active);
      await fit();
      await shot("review");
      await press(page.getByRole("link", { name: pick("Agent 工作台", "Agent Workbench"), exact: true }));
      await compare("东 · 换装", "East · Outfit").waitFor();
      assert.equal(await compare("东 · 换装", "East · Outfit").getAttribute("aria-pressed"), "true");
      await press(compare("施法", "Cast"));
      await comparison.locator('.aw-turn-toolbar [aria-pressed="true"]', { hasText: pick("施法", "Cast") }).waitFor();
      await ready();
      assert.equal(await comparison.locator("img").count(), 4);
      await shot("cast");
      await press(compare("待机", "Idle"));
      await comparison.locator('.aw-turn-toolbar [aria-pressed="true"]', { hasText: pick("待机", "Idle") }).waitFor();
      await ready();
      assert.equal(await comparison.locator("img").count(), 4);
      await press(btn(pick("工作流工具", "Workflow tools")));
      await press(page.getByRole("dialog").locator('a[href*="/production"]').first());
      await page.waitForURL((u) => u.pathname.endsWith("/production"));
      await fit();
      assert(new URL(page.url()).searchParams.get("slotId")?.includes("idle"));
      console.log(out, "ok");
    } catch (e) {
      await shot("failed").catch(() => {});
      throw e;
    } finally {
      await browser.close();
    }
  }
  assert.deepEqual(errors, []);
}
main()
  .catch((e) => {
    console.error(e.stack.slice(0, 800));
    process.exitCode = 1;
  })
  .finally(() => kids.forEach((p) => p.kill()));

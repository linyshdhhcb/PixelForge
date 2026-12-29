const path = require("node:path"),
  fs = require("node:fs"),
  assert = require("node:assert/strict"),
  { spawn } = require("node:child_process");
const repo = process.cwd(),
  { chromium, webkit } = require(path.join(repo, "web/node_modules/@playwright/test"));
const root = path.join(repo, "artifacts/qa/asset-quality/08");
const run = process.argv[2] ?? "1";
assert(/^[1-9]\d?$/.test(run));
const dir = path.join(root, "live-" + run);
const expected = JSON.parse(fs.readFileSync(path.join(dir, "expected.json")));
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
    PIXELFORGE_TRIAL_MAX_PLANNER_SESSIONS: "32",
    PIXELFORGE_REVISION_SETS: "1",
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
      const agent = url + "/agent?runId=" + src.jobId,
        sets = "/revision-sets";
      const snapshot = async (name) => {
        const r = await data(sets);
        console.log(name, r.set.state, r.set.patches, r.set.complete, r.set.calls, r.current.epoch);
        fs.writeFileSync(path.join(dir, name + ".json"), JSON.stringify(r, null, 2));
        return r;
      };
      async function worker(stage, code = 0) {
        const kid = start("bun", ["tests/integration/sets/worker.ts", stage], repo);
        const actual = await new Promise((r, b) => {
          kid.once("exit", r);
          kid.once("error", b);
        });
        assert.equal(actual, code);
      }
      await page.goto(agent);
      await btn("整套修改").waitFor();
      if (mobile) await page.locator(".pf-language-select").selectOption("en");
      await press(btn(pick("整套修改", "Edit set")));
      const panel = page.locator(".aw-set");
      await panel.scrollIntoViewIfNeeded();
      await fit();
      await shot("first");
      const before = await data(sets);
      if (!mobile && before.current.epoch === 1 && before.set.baseId === null) {
        const prompt = page.getByRole("textbox", { name: "整套修改要求" });
        await prompt.fill(expected.instruction);
        await prompt.press("Enter");
        await panel.getByText(/正在处理/).waitFor();
        const started = await snapshot("started");
        const again = await fetch(api + endpoint + sets, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            kind: "modify",
            instruction: expected.instruction,
            baseId: before.current.id,
            epoch: 1,
          }),
        });
        assert.equal((await again.json()).set.id, started.set.id);
        await shot("queued");
        await worker("interrupt", 86);
        const crash = await snapshot("interrupted");
        assert(crash.set.complete >= 3);
        await worker("failed");
        const fail = await snapshot("failed");
        assert.equal(fail.set.complete, 11);
        assert.equal(fail.current.id, before.current.id);
      }
      if (!mobile) {
        const current = await data(sets);
        if (current.set.state === "failed") {
          await btn("继续处理").waitFor();
          await shot("error");
          await press(btn("继续处理"));
          await panel.getByText(/正在处理/).waitFor();
          await shot("retry");
        }
        if (["queued", "running"].includes((await data(sets)).set.state)) await worker("resume");
        const ready = current.current.epoch===1 ? await snapshot("candidate") : current;
        assert.equal(ready.set.state, "succeeded");
        assert.equal(ready.set.calls, 1);
        if (ready.current.epoch === 1) {
          assert.equal(ready.set.patches, 12);
          assert.deepEqual(
            ready.set.plan
              .filter((x) => ["palette", "costume"].includes(x.method))
              .map((x) => x.id)
              .sort(),
            expected.patch.sort(),
          );
          await btn("采用整套修改").waitFor();
          await shot("candidate");
          await fit();
          await press(btn("采用整套修改"));
          await btn("撤销整套修改").waitFor();
        }
      }
      const initial = await data(sets);
      if (mobile && initial.current.epoch === 2) {
        await press(btn("Undo set"));
        await btn("Redo set").waitFor();
        await fit();
        await shot("undo");
        const undo = await snapshot("undo");
        assert.equal(undo.current.id, initial.set.baseId);
        await press(btn("Redo set"));
        await btn("Undo set").waitFor();
        await snapshot("redo");
      }
      await panel.scrollIntoViewIfNeeded();
      await fit();
      const rows=page.locator("#aw-outputs .aw-asset");
      await rows.nth(22).waitFor({state:"attached"});
      assert.equal(await rows.count(),23);
      await shot("result");
      const choose=async (index)=>{await press(rows.nth(index));await page.waitForFunction((idx)=>document.querySelectorAll("#aw-outputs .aw-asset")[idx]?.getAttribute("aria-pressed")==="true",index)};
      async function switchPair(){
        const preview=page.locator(".aw-preview");
        const toggle=async name=>press(preview.getByRole("button",{name,exact:true}));
        const image=async()=>preview.evaluate(el=>Array.from(el.querySelectorAll("img")).map(x=>x.src).join(",")+" "+Array.from(el.querySelectorAll("[style]")).map(e=>e.style.backgroundImage).join(""));
        const after=await image();
        await toggle(pick("原稿","Original"));
        assert.notEqual(await image(),after);
        await toggle(pick("交付版","Release"));
        assert.equal(await image(),after);
      }
      await switchPair();
      await choose(8);await switchPair();
      await fit();await shot("action");
      await choose(22);await fit();
      const done = await snapshot(out + "-final");
      assert.equal(done.current.id, done.set.id);
      const [file] = await Promise.all([
        page.waitForEvent("download"),
        press(panel.getByRole("link", { name: pick("下载当前版", "Download release") })),
      ]);
      await file.saveAs(path.join(dir, out + "-autumn.zip"));
      const old = Buffer.from(
        await (await fetch(api + endpoint + sets + "/" + done.set.baseId + "/download")).arrayBuffer(),
      );
      assert(old.equals(fs.readFileSync(path.join(dir, "spring.zip"))));
      await press(panel.getByRole("link",{name:pick("查看交付版","Release library")}));
      await page.locator(".pf-library-results").getByText(/23/).first().waitFor();await fit();await shot("library");
    } catch (e) {
      await shot("unexpected");
      console.error(
        (
          await page
            .locator(".aw-composer")
            .innerText()
            .catch(() => "")
        ).slice(0, 320),
      );
      throw e;
    } finally {
      await browser.close();
    }
  }
  assert.deepEqual(errors, []);
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => {
    for (const kid of kids) if (kid.exitCode === null) kid.kill();
  });

const path = require("node:path"),
  fs = require("node:fs"),
  assert = require("node:assert/strict"),
  { spawn } = require("node:child_process");
const repo = process.cwd(),
  { chromium, webkit } = require(path.join(repo, "web/node_modules/@playwright/test"));
const root = path.join(repo, "artifacts/qa/asset-quality/06");
const run = process.argv[2] ?? "1";
assert(/^[1-9]\d?$/.test(run));
const dir = path.join(root, "ui-" + Date.now());
const src = JSON.parse(fs.readFileSync(path.join(root, "cool-" + run + "/run.json"), "utf8")).units.set;
const database = path.join(dir, "local-data");
{
  const old = path.join(root, "cool-" + run + "/local-data");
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
    const styleUrl = url + "/style?planId=" + src.planId;
    const manager = page.locator(".pw-ref-manager");
    const action = async (l, ok = true) => {
      const pending = page.waitForResponse(
        (r) => r.url().endsWith("/style/references") && r.request().method() === "POST",
      );
      await press(l);
      const res = await pending;
      const body = await res.json();
      assert.equal(
        res.ok(),
        ok,
        JSON.stringify({ status: res.status(), code: body.code, reason: body.details?.reason }),
      );
      if (ok)
        await page
          .getByText("v" + body.style.number, { exact: true })
          .first()
          .waitFor();
      return body.style;
    };
    try {
      await page.goto(styleUrl);
      await manager.waitFor();
      if (mobile) await page.locator(".pf-language-select").selectOption("en");
      const change = btn(pick("替换参考", "Replace reference"));
      await change.waitFor();
      await page.locator(".pw-reference img").evaluate((img) => img.decode());
      await fit();
      await shot("first");
      await press(manager.locator("summary"));
      await manager.scrollIntoViewIfNeeded();
      await shot("facts");
      await press(change);
      const file = page.locator("input[type=file]");
      const submit = btn(pick("保存参考", "Save reference"));
      await file.setInputFiles({ name: "bad.png", mimeType: "image/png", buffer: Buffer.alloc(80, 1) });
      await action(submit, false);
      await manager.getByRole("alert").waitFor();
      await fit();
      await shot("invalid");
      await file.setInputFiles(path.join(root, (mobile ? "cool" : "warm") + "-" + run + "/reference.png"));
      await page.locator("[name=origin]").fill("PixelForge QA " + out);
      await page.locator("[name=instruction]").fill(pick("质感校准", "Material calibration"));
      const edited = await action(submit);
      await manager.getByText("PixelForge QA " + out, { exact: true }).waitFor();
      await fit();
      await shot("replace");
      assert.equal(edited.payload.palette.policy, "strict");
      await action(btn(pick("移除引用", "Remove reference")));
      await page.locator(".pw-ref-row").waitFor({ state: "detached" });
      await press(btn(pick("添加参考", "Add reference")));
      await press(manager.getByRole("combobox"));
      const option = page.getByRole("option").filter({ hasText: "青瓷药壶" }).first();
      await option.waitFor();
      await fit();
      await shot("options");
      if (mobile) await press(option);
      else {
        await option.focus();
        await page.keyboard.press("Enter");
      }
      await page.locator("[name=origin]").fill("Approved QA " + out);
      await page.locator("[name=license]").fill("Project internal");
      const registered = await action(submit);
      assert.equal(registered.payload.references[0].proof.allowExternal, false);
      await manager.getByText("Approved QA " + out, { exact: true }).waitFor();
      await press(page.getByRole("link", { name: pick("Agent 工作台", "Agent Workbench"), exact: true }));
      await press(btn(pick("追加风格", "Add style rule")));
      const instruction = pick("铜器高光收窄到一像素。", "Keep glaze reflections crisp.");
      await page.locator(".aw-composer textarea").fill(instruction);
      await press(btn(pick("保存规则", "Save rule")));
      await page.getByText(/风格已保存|Style saved/).waitFor();
      await fit();
      await shot("rule");
      const next = (await data()).style;
      assert(next.payload.guide.rules.includes(instruction));
      await press(btn(pick("工作流工具", "Workflow tools")));
      await press(page.getByRole("dialog").locator('a[href*="/style"]').first());
      await manager.getByText(instruction, { exact: true }).waitFor();
      await fit();
      await page.locator("select[name=style-version]").selectOption(initial.id);
      await page.waitForURL((u) => u.searchParams.get("styleId") === initial.id);
      await manager.getByText(initial.payload.references[0].proof.origin, { exact: true }).waitFor();
      assert.equal(await change.count(), 0);
      assert.deepEqual((await data("/style/" + initial.id)).style, initial);
      console.log(out, "ok", next.number);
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

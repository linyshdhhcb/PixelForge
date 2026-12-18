const path = require("node:path"),
  fs = require("node:fs"),
  assert = require("node:assert/strict"),
  { spawn } = require("node:child_process");
const repo = process.cwd(),
  { chromium, webkit } = require(path.join(repo, "web/node_modules/@playwright/test"));
const [item, route, limit = "3", mode = "run"] = process.argv.slice(2);
assert(["S2", "A1"].includes(item) && ["pixelbolt", "aseprite"].includes(route));
const root = path.join(repo, "artifacts/qa/asset-quality/05", item),
  dir = path.join(root, route);
const src = JSON.parse(fs.readFileSync(path.join(dir, "source.json"), "utf8"));
const race = mode === "contention";
const database = race ? path.join(dir, "race-" + Date.now()) : path.join(root, "local-data");
if (race) {
  const old = path.join(root, "local-data");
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
const mobile = route === "aseprite";
const api = "http://127.0.0.1:34127",
  web = "http://127.0.0.1:34128";
const endpoint = "/api/v1/projects/" + src.projectId + "/assets/" + src.assetId;
const url = web + "/studio/projects/" + src.projectId + "/agent?planId=" + src.planId + "&assetId=" + src.assetId;
const edits =
  item === "A1"
    ? [
        "只把琉璃铃身改成青蓝色，保留挂架和铃舌的颜色。",
        "沿用刚才的青蓝色，把摆幅加大，挂点和总时长不变。",
        "只把冷光峰值推迟到过中线之后，其他节奏保持。撤销时要能回到上一个版本。",
      ]
    : ["只增加树脂边缘缺口，保留盾徽和木芯"];
const kids = [];
function start(exe, args, cwd) {
  const env = {
    ...process.env,
    PORT: "34127",
    PIXELFORGE_DATA_DIR: database,
    PIXELFORGE_LOG_DIR: path.join(root, "logs"),
    PIXELFORGE_TRIAL_MAX_PLANNER_SESSIONS: String(src.cap),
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
  start("bun", ["src/worker/main.ts"], repo);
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
  const browser = await (mobile ? webkit : chromium).launch({ headless: true });
  const page = await browser.newPage({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    locale: "zh-CN",
    hasTouch: mobile,
  });
  page.on("pageerror", (e) => console.log("error", e.message.slice(0, 120)));
  page.on("response", (r) => {
    if (r.status() >= 400) console.log("status", r.status(), new URL(r.url()).pathname);
  });
  const shot = (name) => page.screenshot({ path: path.join(dir, name + ".png"), fullPage: true, scale: "css" });
  const history = async () => {
    const r = await fetch(api + endpoint + "/edit-history");
    assert(r.ok);
    return r.json();
  };
  const pick = async (number) =>
    page
      .locator(".aw-version-tabs button")
      .nth(number - 1)
      .click();
  try {
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.locator(".aw-version-picture").first().waitFor({ timeout: 16000 });
    const editor = page.locator(".aw-composer textarea");
    const current = () => page.locator(".aw-version").getAttribute("data-revision");
    const initial = await history();
    console.log(
      item,
      route,
      "versions",
      initial.revisions.length,
      "enabled",
      initial.enabled,
      "jobs",
      initial.jobs.length,
    );
    assert.equal(initial.activeId, src.revision);
    if (race) {
      const winner = initial.revisions.at(-1);
      const second = await browser.newPage({ viewport: page.viewportSize(), locale: "zh-CN", hasTouch: mobile });
      await second.goto(url);
      await second.locator(".aw-version-tabs button").nth(1).click();
      await pick(winner.number);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: path.join(dir, "first.png"), scale: "css" });
      await page.goto(url.replace("/agent?", "/review?"));
      await page.getByRole("link", { name: /在工作台继续修改与对比|Continue editing in Workbench/ }).click();
      await page.locator('.aw-version[data-revision="' + winner.id + '"]').waitFor({ timeout: 8500 });
      const vote = async (view, button) => {
        const response = view.waitForResponse(
          (r) => r.url().endsWith(endpoint + "/reviews") && r.request().method() === "POST",
          { timeout: 9000 },
        );
        await view.getByRole("button", { name: button }).click({ timeout: 7500 });
        return (await response).status();
      };
      assert.equal(await vote(page, /采用此版|Adopt version/), 200);
      assert.equal((await history()).activeId, winner.id);
      const summary = await (
        await fetch(api + "/api/v1/projects/" + src.projectId + "/generation/workspace-summary?planId=" + src.planId)
      ).json();
      const output = summary.variants.find((v) => v.artifact?.assetId === src.assetId).artifact;
      assert.equal(output.revisionId, winner.id);
      assert.equal(output.fileId, winner.files.find((f) => f.fileKey === "prop").id);
      if (mobile)
        assert.equal(output.sourceFiles[0].fileId, winner.files.find((f) => f.fileKey === "aseprite-source").id);
      assert.equal(await vote(second, /采用此版|Adopt version/), 409);
      assert.equal((await history()).activeId, winner.id);
      await second.locator(".aw-version [role=alert]").first().waitFor({ timeout: 6500 });
      await second.screenshot({ path: path.join(dir, "conflict.png"), scale: "css" });
      await pick(1);
      assert.equal(await vote(page, /恢复此版|Restore version/), 200);
      const final = await history();
      assert.equal(final.activeId, src.revision);
      assert.deepEqual(final.jobs, initial.jobs);
      fs.writeFileSync(
        path.join(dir, "contention.json"),
        JSON.stringify({ output, restored: final.activeId, requests: final.jobs.length }, null, 2),
      );
      console.log("review-to-workbench / adopt / conflict / restore OK", output.fileId);
      return;
    }
    if (mode === "probe") {
      await shot("probe");
      return;
    }
    let parent = src.revision;
    for (const [i, text] of edits.slice(0, Number(limit)).entries()) {
      let h = await history(),
        job = h.jobs.find((j) => j.parentId === parent);
      if (!job) {
        assert.equal(mode, "run");
        if ((await current()) !== parent) await pick(i + 1);
        assert.equal(await current(), parent);
        await editor.fill(text);
        const response = page.waitForResponse(
          (r) => r.url().endsWith(endpoint + "/revision-plans") && r.request().method() === "POST",
          { timeout: 12000 },
        );
        await editor.press("Enter");
        const r = await response,
          plan = await r.json();
        assert.equal(r.status(), 202, JSON.stringify({ code: plan.code, reason: plan.details?.reason }));
        assert.equal(plan.sourceRevisionId, parent);
        console.log("queued", plan.id, plan.jobId);
        job = { id: plan.id, state: "queued" };
      }
      const started = Date.now();
      while (["queued", "running"].includes(job.state) && Date.now() - started < 340000) {
        await wait(1100);
        h = await history();
        job = h.jobs.find((j) => j.id === job.id);
      }
      assert.equal(job.state, "succeeded", JSON.stringify(job));
      const v = h.revisions.find((v) => v.id === job.candidateId);
      assert(v && v.status === "candidate" && v.parentId === parent);
      const view = page.locator('.aw-version[data-revision="' + v.id + '"]');
      if (initial.jobs.some((j) => j.id === job.id)) await pick(v.number);
      await view.waitFor({ timeout: 9000 });
      assert.equal(h.activeId, src.revision);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await wait(450);
      for (const format of [item === "A1" ? "gif" : null, "png", "json", mobile ? "aseprite" : null].filter(Boolean)) {
        const got = page.waitForEvent("download", { timeout: 12000 });
        await view.locator('[data-format="' + format + '"]').click();
        const file = await got;
        assert.match(file.suggestedFilename(), /^candidate-/);
        await file.saveAs(path.join(dir, "v" + v.number + "." + format));
      }
      await shot("view-" + v.number);
      fs.writeFileSync(path.join(dir, "history-" + v.number + ".json"), JSON.stringify(h, null, 2));
      console.log("downloaded", v.number, v.id, Date.now() - started);
      parent = v.id;
    }
    if (Number(limit) >= edits.length) {
      const revision = await current();
      await page.reload();
      await page.locator('.aw-version[data-revision="' + revision + '"]').waitFor();
      await page.getByRole("button", { name: /撤销本轮|Undo edit/ }).click();
      assert.notEqual(await current(), revision);
      await page.getByRole("button", { name: /重做|Redo/ }).click();
      assert.equal(await current(), revision);
      await page.getByRole("button", { name: /对比原稿|Compare original/ }).click();
      assert.equal(await page.locator(".aw-version-picture").count(), 2);
      await shot("compare");
    }
  } catch (e) {
    await shot("failed").catch(() => {});
    throw e;
  } finally {
    await browser.close();
  }
}
main()
  .catch((e) => {
    console.error(e.message.slice(0, 390));
    process.exitCode = 1;
  })
  .finally(() => kids.forEach((p) => p.kill()));

const path = require("node:path"),
  fs = require("node:fs"),
  assert = require("node:assert/strict"),
  { spawn } = require("node:child_process");
const repo = process.cwd(),
  { chromium, webkit } = require(path.join(repo, "web/node_modules/@playwright/test"));
const root = path.join(repo, "artifacts/qa/asset-quality/09");
const dir = path.join(root, "preview");
const stage = process.argv[2] ?? "smoke";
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
    PIXELFORGE_SCENE_PREVIEW: stage === "rollback" ? "0" : "1",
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

  const spring = JSON.parse(fs.readFileSync(path.join(dir, "spring.json"))),
    autumn = JSON.parse(fs.readFileSync(path.join(dir, "autumn.json")));
  const route = url + "/review?runId=" + src.jobId;
  const write = (name, value) => fs.writeFileSync(path.join(dir, name + ".json"), JSON.stringify(value, null, 2));
  const errors = [];
  for (const mobile of [false, true]) {
    const name = mobile ? "mobile" : "desktop";
    const browser = await (mobile ? webkit : chromium).launch({ headless: true });
    const options = {
      viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      locale: "zh-CN",
      hasTouch: mobile,
      isMobile: mobile,
      deviceScaleFactor: mobile ? 3 : 1,
    };
    let generated = 0;
    const create = async (video = false) => {
      const page = await browser.newPage({
        ...options,
        ...(video ? { recordVideo: { dir, size: options.viewport } } : {}),
      });
      page.setDefaultTimeout(15000);
      page.on("pageerror", (err) => {
        console.error(err.message);
        errors.push(err.message);
      });
      page.on("request", (req) => {
        if (req.method() === "POST" && req.url().includes(endpoint + "/")) generated++;
      });
      return page;
    };
    const page = await create(stage === "walk");
    const button = (label) => page.getByRole("button", { name: label, exact: true });
    const click = async (l) => (mobile ? l.tap() : l.click());
    const take = async (tag) => page.screenshot({ path: path.join(dir, name + "-" + tag + ".png"), scale: "css" });
    const state = () => page.evaluate(() => window.__scene?.state());
    const canvas = page.locator(".scene-viewport canvas");
    const waitFor = async (p, id) => p.waitForFunction((id) => window.__scene?.state()?.setId === id, id);
    const enter = async (s = autumn) => {
      await page.goto(route + "&view=scene&sceneSet=" + s.setId);
      await waitFor(page, s.setId);
      await canvas.scrollIntoViewIfNeeded();
    };
    try {
      if (stage === "navigation") {
        await page.route("**/studio/projects/*/review**", async route => {
          await wait(450);
          await route.continue();
        });
        await page.goto(url + "/production?runId=" + src.jobId + "&view=canvas");
        const link = page.locator(".cr-links a[href*='/review']");
        await link.waitFor();
        const next = new URL(await link.getAttribute("href"), web);
        await click(link);
        const leaving = await page.locator(".cr-work").evaluateAll(nodes => nodes.map(node => node.inert));
        assert(leaving.every(Boolean), "the old workspace must not receive clicks");
        await page.waitForURL(next.href);
        await page.locator("#quality").waitFor();
        await take("navigation");
        console.log(name, "navigation", leaving.length ? "inert" : "complete");
      }
      if (stage === "rollback") {
        await page.goto(route);
        await click(button("场景"));
        const poster = page.locator(".pw-review-scene img");
        await poster.waitFor();
        await poster.evaluate((el) => el.decode());
        assert.equal(await canvas.isVisible(), false);
        await take("rollback");
        await click(button("素材"));
        await page.locator(".pw-review-media").waitFor();
        console.log(name, "static fallback");
      }
      if (stage === "natural") {
        await page.goto(route);
        await click(button("场景"));
        await canvas.waitFor();
        assert.equal(await canvas.getAttribute("data-version"), autumn.setId);
        await click(button("暂停"));
        const pixels = () => canvas.evaluate((el) => el.toDataURL());
        const before = await pixels();
        await click(button("播放"));
        if (mobile) {
          const b = await page.locator(".scene-N").boundingBox();
          await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
          await click(button("施法"));
        } else {
          await canvas.focus();
          await page.keyboard.down("ArrowUp");
        }
        await wait(280);
        if (!mobile) await page.keyboard.up("ArrowUp");
        await click(button("暂停"));
        assert.notEqual(await pixels(), before);
        await take("natural");
        const box = await canvas.boundingBox();
        const [x, y] = autumn.interaction.at;
        const hit = {
          position: {
            x: (box.width * x) / (autumn.board.columns * autumn.board.tile),
            y: (box.height * (y + 14)) / (autumn.board.rows * autumn.board.tile),
          },
        };
        if (mobile) await canvas.tap(hit);
        else await canvas.click(hit);
        const link = page.locator(".scene-target a").first();
        assert((await link.getAttribute("href")).includes(autumn.interaction.revisionId));
        console.log(name, "live input and coordinate hit");
      }
      if (stage === "smoke") {
        await page.goto(route);
        await click(button("场景"));
        await waitFor(page, autumn.setId);
        await canvas.scrollIntoViewIfNeeded();
        console.log(name, await state());
        await take("smoke");
      }

      if (stage === "walk") {
        const runs = [];
        for (const [index, s] of [spring, autumn].entries()) {
          const seq = [],
            tag = index ? "autumn" : "spring";
          await enter(s);
          const pause = async () => {
            if (!(await state()).paused) await click(button("暂停"));
          };
          await pause();
          const tick = async (ms) => page.evaluate((ms) => window.__scene.step(ms), ms);
          const record = async (label) => {
            const v = await state();
            seq.push({ label, ...v });
            return v;
          };
          const move = async (dir, pixels, stay = false) => {
            const b = page.locator(".scene-" + dir);
            const key = { N: "ArrowUp", E: "ArrowRight", W: "KeyA", S: "KeyS" }[dir];
            if (mobile) {
              await b.scrollIntoViewIfNeeded();
              await page.evaluate(
                (ms) =>
                  document.addEventListener(
                    "pointerdown",
                    () => {
                      window.__scene.step(ms);
                      window.moveState = window.__scene.state();
                    },
                    { once: true },
                  ),
                pixels * 16,
              );
              await b.tap();
            } else {
              await canvas.focus();
              await page.keyboard.down(key);
            }
            if (!mobile) await tick(pixels * 16);
            const v = mobile ? await page.evaluate(() => window.moveState) : await record("move-" + dir);
            if (mobile) seq.push({ label: "move-" + dir, ...v });
            assert.equal(v.direction, dir);
            assert.equal(v.action, "walk");
            if (!stay) {
              if (!mobile) await page.keyboard.up(key);
            }
            return v;
          };
          if (mobile) {
            await click(page.locator(".scene-N"));
            assert.equal((await state()).action, "idle");
          }
          const entrance = await record("entry");
          assert.deepEqual(entrance.foot, s.board.entry);
          await tick(0);
          assert.deepEqual((await move("N", 48)).foot, [88, 136]);
          const shore = await move("E", 160);
          assert(shore.hit);
          assert.deepEqual(shore.foot, [175, 136]);
          await take(tag + "-shore");
          await move("W", 23);
          await take(tag + "-front");
          assert((await move("N", 10)).hit);
          await move("W", 24);
          await move("N", 31);
          await move("E", 24);
          await take(tag + "-behind");
          await move("W", 64);
          await move("N", 9);
          assert.deepEqual((await state()).foot, [88, 88]);
          await click(button("交互"));
          await click(button("交互"));
          await tick(290);
          assert.equal((await record("chime")).rings, 1);
          await take(tag + "-bell");
          await tick(3200);
          for (const d of ["E", "W", "S", "N"]) {
            await move(d, 1);
            await click(button("施法"));
            await click(button("施法"));
            await tick(210);
            const v = await record("cast-" + d);
            assert.equal(v.action, "cast");
            assert.equal(v.revision, s.moves[d + "-cast"].revisionId);
            await take(tag + "-" + d);
            await tick(2000);
            assert.equal((await record("idle-" + d)).action, "idle");
          }
          assert.equal((await state()).casts, 4);
          await click(button("逐帧"));
          const before = await state();
          const alt = index ? spring : autumn;
          await page.locator(".scene-toolbar select").first().selectOption(alt.setId);
          await waitFor(page, alt.setId);
          const after = await state();
          assert.deepEqual(after.foot, before.foot);
          assert.equal(after.time, before.time);
          assert.equal(after.elapsed, before.elapsed);
          await page.locator(".scene-toolbar select").first().selectOption(s.setId);
          await waitFor(page, s.setId);
          await click(button(s.interaction.title));
          const target = page.locator(".scene-target");
          const link = target.getByRole("link", { name: "定位到验收" });
          assert((await link.getAttribute("href")).includes(s.interaction.revisionId));
          await click(link);
          await page.waitForURL((u) => u.searchParams.get("revisionId") === s.interaction.revisionId);
          const expectedURL = "/media/" + s.interaction.fileId + "/download?format=png";
          const dl = page.locator('a[href*="' + expectedURL + '"]').first();
          await dl.waitFor();
          const [download] = await Promise.all([page.waitForEvent("download"), click(dl)]);
          const hash = require("node:crypto")
            .createHash("sha256")
            .update(fs.readFileSync(await download.path()))
            .digest("hex");
          assert.equal(hash, s.interaction.sha256);
          await page.goBack();
          await waitFor(page, s.setId);
          assert.deepEqual((await state()).foot, before.foot);
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          runs.push({ tag, digest: s.digest, version: s.setId, layout: s.layout, seq, hash });
          write(name + "-runs", runs);
          console.log(name, tag, "pass", seq.length);
        }
        const video = page.video();
        await page.close();
        await video.saveAs(path.join(dir, name + "-spring-autumn.webm"));
      }

      if (stage === "perf") {
        const times = [];
        for (let i = 0; i < 5; i++) {
          const p = i === 4 ? page : await create();
          await p.goto(route + "&view=scene&sceneSet=" + autumn.setId, { waitUntil: "commit" });
          await waitFor(p, autumn.setId);
          const ready = await p.evaluate(() => {
            const e = performance.getEntriesByName("pixelforge.scene.ready")[0];
            return {
              page: e.startTime + e.duration,
              scene: e.duration,
              missing: e.detail.missing,
              checked: e.detail.checked,
            };
          });
          times.push(ready);
          assert.equal(ready.missing, 0);
          if (i !== 4) await p.close();
        }
        await canvas.scrollIntoViewIfNeeded();
        const median = times.map((v) => v.page).sort((a, b) => a - b)[2];
        await canvas.focus();
        const trace = await page.evaluate(
          () =>
            new Promise((resolve) => {
              const values = [],
                v = window.__scene.state(),
                start = performance.now();
              let prev;
              function frame(t) {
                if (prev) values.push(t - prev);
                prev = t;
                if (t - start < 60000) return requestAnimationFrame(frame);
                resolve({
                  values,
                  elapsed: t - start,
                  advanced: window.__scene.state().time - v.time,
                  error: !!document.querySelector("[data-render-error]"),
                  counts: { ...window.__sceneCounts },
                });
              }
              requestAnimationFrame(frame);
            }),
        );
        const p95 = [...trace.values].sort((a, b) => a - b)[Math.ceil(trace.values.length * 0.95) - 1];
        write(name + "-perf", { version: browser.version(), options, median, p95, times, ...trace });
        console.log(name, median, p95, trace.advanced, trace.values.length);
        assert(
          median <= 3000 &&
            p95 <= (mobile ? 40 : 25) &&
            !trace.error &&
            trace.advanced > 54000 &&
            trace.counts.loops === 1,
        );
      }
      if (stage === "cleanup") {
        await page.goto(route);
        const samples = [];
        for (let i = 0; i < 20; i++) {
          await click(button("场景"));
          await waitFor(page, autumn.setId);
          await page.waitForFunction(() => window.__sceneCounts.loops === 1);
          const active = await page.evaluate(() => window.__sceneCounts);
          await click(button("素材"));
          await page.waitForFunction(
            () => !window.__scene && Object.values(window.__sceneCounts).every((n) => n === 0),
          );
          const freed = await page.evaluate(() => window.__sceneCounts);
          samples.push({ active, freed });
        }
        write(name + "-cleanup", { samples, generated });
        console.log(name, samples.length, samples[0]);
      }
      if (stage === "fault") {
        await page.emulateMedia({ reducedMotion: "reduce" });
        await enter();
        assert((await state()).paused);
        const check = () => canvas.evaluate((el) => el.toDataURL());
        const image = await check();
        const versions = page.locator(".scene-toolbar select").first(),
          prop = page.locator(".scene-toolbar select").last();
        const fail = async () => {
          await button("重试").waitFor();
          assert.equal((await state()).setId, autumn.setId);
          assert.equal(await check(), image);
        };
        const pathMatch = "**/media/" + spring.moves["W-walk"].fileId + "*";
        await page.route(pathMatch, (r) => r.fulfill({ status: 404 }), { times: 1 });
        await versions.selectOption(spring.setId);
        await fail();
        await take("missing");
        await page.route(pathMatch, (r) => r.fulfill({ contentType: "image/png", body: "corrupt" }), { times: 1 });
        await click(button("重试"));
        await fail();
        await take("corrupt");
        await click(button("重试"));
        await waitFor(page, spring.setId);
        let arrived, go;
        const fetched = new Promise((r) => (arrived = r)),
          late = new Promise((r) => (go = r));
        await page.route(
          "**/scene?setId=" + autumn.setId,
          async (r) => {
            const response = await r.fetch();
            arrived();
            await late;
            await r.fulfill({ response }).catch(() => {});
          },
          { times: 1 },
        );
        await versions.selectOption(autumn.setId);
        await Promise.race([
          fetched,
          wait(6000).then(() => {
            throw Error("response never arrived");
          }),
        ]);
        await versions.selectOption(spring.setId);
        go();
        await page.waitForFunction(() => performance.getEntriesByName("pixelforge.scene.ready").length >= 3);
        await wait(280);
        assert.equal((await state()).setId, spring.setId);
        await prop.selectOption(spring.props[1].id);
        await button(spring.props[1].name).waitFor();
        await prop.selectOption(spring.interaction.revisionId);
        await button(spring.interaction.title).waitFor();
        await canvas.focus();
        await page.keyboard.down("ArrowUp");
        await page.keyboard.press("Tab");
        await page.keyboard.up("ArrowUp");
        assert.equal((await state()).action, "idle");
        const input = page.locator('input[type="search"],input[placeholder*="名称"]').first();
        await input.focus();
        await page.keyboard.press("Space");
        assert.equal((await state()).casts, 0);
        await click(button("播放"));
        await page.evaluate(() => window.dispatchEvent(new Event("blur")));
        const elapsed = (await state()).time;
        await wait(350);
        assert.equal((await state()).time, elapsed);
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await page.waitForFunction((t) => window.__scene.state().time > t, elapsed);
        await click(button("暂停"));
        await click(page.getByText("EN", { exact: true }).first());
        await button("Cast").waitFor();
        await take("english");
        write(name + "-fault", {
          missing: true,
          corrupt: true,
          late: true,
          blur: true,
          focus: true,
          reduced: true,
          generated,
        });
        console.log(name, "faults passed");
      }
      assert.equal(generated, 0);
      assert.deepEqual(errors, []);
    } catch (e) {
      if (!page.isClosed()) await take("unexpected");
      console.error(
        name,
        await page
          .locator(".scene-play")
          .innerText({ timeout: 1200 })
          .catch(() => "missing"),
      );
      throw e;
    } finally {
      await page.close();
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

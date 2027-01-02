import { createRequire } from "node:module";
import { readFile, stat } from "node:fs/promises";

import assert from "node:assert/strict";
const { chromium, expect } = createRequire(new URL("../../web/package.json", import.meta.url))("@playwright/test");
import { server, url } from "./preview.mjs";
const browser = await chromium.launch();
try {
  // Inspect the static response without relying on hydration or a signed-in browser.
  const crawler = await browser.newPage({ javaScriptEnabled: false });
  const voxels = ["roadster", "fighter", "cottage"];
  for (const slug of voxels) {
    for (const [ext, mime] of [["mp4", "video/mp4"], ["zip", "application/zip"], ["png", "image/png"]]) {
      const file = slug + "." + ext;
      const response = await crawler.request.get(url + "voxel/" + file);
      assert.equal(response.status(), 200);
      assert.equal(response.headers()["content-type"], mime);
      assert((await response.body()).equals(await readFile("docs/media/voxel/" + file)), file);
    }
  }
  const sitemap = await crawler.request.get(url + "sitemap.xml");
  assert.equal(sitemap.status(), 200);
  const entries = [...(await sitemap.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => new URL(m[1]));
  const base = new URL(url).pathname;
  const site = entries.find(entry => entry.pathname === base)?.href;
  assert(site, "Missing sitemap homepage");
  const games = ["yimu-xiantian", "gangtie-yujin", "shenyuan-mojian"];
  const primary = ["", "library/", "starter/", "guide/", "en/guide/", "voxel/", "en/voxel/"];
  const paths = [...primary, ...games.map(game => "games/" + game + "/")];
  assert.deepEqual(entries.map(entry => entry.href).sort(), paths.map(path => site + path).sort());
  const { counts } = JSON.parse(await readFile("starter/manifest.json", "utf8"));
  const directory = await crawler.request.get(url + "llms.txt");
  assert.equal(directory.status(), 200);
  const index = await directory.text();
  const references = new Set(index.match(/https?:\/\/[^\s)<>]+/g));
  assert([...references].some(link => new URL(link).pathname.endsWith("/README.md")), "Missing README link");
  assert.doesNotMatch(index, /[(\/](?:settings|studio|integrations)(?:\/|[?#)\s]|$)/m);
  for (const path of primary) assert(references.has(site + path), "Missing llms.txt entry: " + path);
  const linksByPage = new Map();
  const titles = new Set();
  for (const entry of entries) {
    assert.equal(entry.protocol, "https:");
    const path = entry.pathname.slice(base.length);
    const response = await crawler.goto(new URL(entry.pathname, url).href);
    assert.equal(response.status(), 200);
    assert.equal(await crawler.locator('link[rel="canonical"]').getAttribute("href"), entry.href);
    assert.equal(await crawler.locator('meta[name="robots"][content*="noindex"]').count(), 0);
    assert(await crawler.locator('meta[name="description"]').getAttribute("content"));
    assert.equal(await crawler.locator("h1").count(), 1, entry.href);
    assert((await crawler.locator("h1").textContent()).trim(), entry.href);
    assert(await crawler.locator('meta[property="og:locale"]').getAttribute("content"));
    assert(await crawler.locator('meta[property="og:image:alt"]').getAttribute("content"));
    assert(await crawler.locator('meta[name="twitter:card"]').getAttribute("content"));
    const image = await crawler.locator('meta[property="og:image"]').getAttribute("content");
    assert(image.startsWith(site), image);
    assert.equal((await crawler.request.head(new URL(new URL(image).pathname, url).href)).status(), 200);
    const schema = crawler.locator('script[type="application/ld+json"]');
    assert.equal(await schema.count(), 1, entry.href);
    const data = JSON.parse(await schema.textContent());
    if (entry.href === site) assert.deepEqual(data.inLanguage, ["zh-CN", "en", "ja", "ko", "es", "pt-BR", "ru"]);
    assert.equal(data.url, entry.href);
    assert(data.name?.trim() && data.description?.trim(), entry.href);
    assert.equal(data.image, image);
    titles.add(await crawler.title());
    const section = path.replace(/^en\//, "");
    if (section === "guide/" || section === "voxel/") {
      const alternate = lang => crawler.locator(`link[rel="alternate"][hreflang="${lang}"]`).getAttribute("href");
      const zh = site + section, en = site + "en/" + section;
      assert.equal(await alternate("zh-CN"), zh);
      assert.equal(await alternate("en"), en);
      assert([zh, en].includes(await alternate("x-default")), entry.href);
    }
    // Resolve links against the published page without sending requests outside the preview.
    const hrefs = await crawler.locator("a[href]").evaluateAll(nodes => nodes.map(node => node.getAttribute("href")));
    const links = new Set(hrefs.map(href => new URL(href, entry).href.split("#")[0]));
    linksByPage.set(entry.href, links);
    if (path === "library/") {
      const body = await crawler.locator("body").innerText();
      for (const count of [counts.assets, counts.animated]) assert(body.includes(String(count)), body);
      assert(links.has(site + "starter/"));
    } else if (path === "starter/") {
      assert(links.has(site + "samples/godot.zip"));
      assert.equal((await crawler.request.head(url + "samples/godot.zip")).status(), 200);
    } else if (section === "voxel/") {
      for (const slug of voxels) assert(links.has(site + "voxel/" + slug + ".zip"), path + slug);
    }
  }
  assert.equal(titles.size, entries.length);
  const reachable = new Set([site]);
  for (const pageUrl of reachable) {
    for (const link of linksByPage.get(pageUrl)) if (linksByPage.has(link)) reachable.add(link);
  }
  for (const entry of entries) assert(reachable.has(entry.href), "Unlinked page: " + entry.href);
  for (const path of ["settings/", "studio/", "integrations/"]) {
    await crawler.goto(url+path);
    assert.equal(await crawler.locator('meta[name="robots"][content*="noindex"]').count(), 1);
  }
  await crawler.close();
  const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(8000);
  const failures = [];
  const endpoint = "https://chat.example.invalid/v1/chat/completions";
  const testKey = "test-key-never-persist";
  const requests = [];
  const coin = JSON.stringify({ sprites: [
    { name: "Coin", ops: [{ op: "ellipse", x: 2, y: 2, w: 28, h: 28, color: "#ffaa22" }] },
  ] });
  let finishMixed, finishRetry;
  const replies = ["OK", coin, coin, "invalid",
    new Promise(resolve => { finishMixed = resolve; }),
    new Promise(resolve => { finishRetry = resolve; }),
  ];
  // Any unmocked service must stay unreachable, even if the app changes its endpoint.
  await page.context().route(/^https?:\/\//, route => {
    if (new URL(route.request().url()).origin === new URL(url).origin) return route.continue();
    failures.push("Unexpected external request");
    return route.abort();
  });
  await page.route(endpoint, async route => {
    const req = route.request();
    assert.equal(req.headers().authorization, "Bearer " + testKey);
    assert.equal(req.postDataJSON().model, "mock-chat");
    const reply = replies[requests.length];
    requests.push(req.postDataJSON().messages);
    if (!reply) return route.abort();
    const content = await reply;
    await route.fulfill({ json: { choices: [{ message: { content } }] } });
  });
  page.on("response", (r) => {
    if (r.status() >= 400) failures.push(r.url());
  });
  page.on("pageerror", (e) => failures.push(e.message));
  page.on("request", (r) => {
    if (r.url() === endpoint) return;
    if (r.url().includes("/api/") || !["GET", "HEAD"].includes(r.method())) failures.push(r.url());
  });
  async function selectTheme(colorScheme) {
    await page.emulateMedia({ colorScheme });
    const shell = page.locator(".pf-shell");
    if (await shell.getAttribute("data-theme") !== colorScheme) await page.locator(".pf-theme").click();
    await page.locator(`.pf-shell[data-theme="${colorScheme}"]`).waitFor();
  }
  async function download(selector) {
    const [file] = await Promise.all([page.waitForEvent("download"), page.locator(selector).first().click()]);
    assert((await stat(await file.path())).size > 0);
    console.log(file.suggestedFilename());
  }
  async function storedBatches() {
    return page.evaluate(async key => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open("PixelForge.browser.v1");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const data = await new Promise((resolve, reject) => {
        const req = db.transaction("batches").objectStore("batches").getAll();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      db.close();
      if (JSON.stringify([localStorage, sessionStorage, data]).includes(key)) throw Error("Stored API key");
      return data.sort((a, b) => a.created - b.created).map(row => row.sprites.map(item => item.name));
    }, testKey);
  }
  try {
    await page.goto(url);
    await page.locator(".pf-starter-link").waitFor();
    assert.equal(await page.locator(".pf-sample-entry").count(), 0, "Local sample editing must stay out of Pages");
    await page.locator(".pf-hero-art img").evaluate(image => image.decode());
    await expect(page.locator(".pf-acp-names")).toContainText("OpenCode");
    await expect(page.getByRole("link", { name: "桌面版 ACP 教程" })).toHaveAttribute("href", /github\.com\/linyshdhhcb\/PixelForge.*#通过-acp-接入本机-agent/);
    await expect(page.locator('.pf-acp-line a[href*="settings"]')).toHaveCount(0);
    const acpNames=page.locator(".pf-acp-names");
    assert(await acpNames.evaluate(el=>el.scrollWidth<=el.clientWidth+1), "Agent names must fit the home page");
    await page.getByRole("button", { name: "自由创作", exact: true }).click();
    const draw = page.getByRole("dialog", { name: "自由创作" });
    await expect(draw.locator("canvas")).toHaveAttribute("width", "32");
    await draw.locator("canvas").click({ position: { x: 3, y: 3 } });
    await draw.getByRole("button", { name: "复制帧" }).click();
    await expect(draw.getByRole("button", { name: "第 2 帧" })).toBeVisible();
    await download(".pf-retouch .rt-foot a[download]");
    await draw.getByRole("button", { name: "关闭", exact: true }).click();
    await draw.getByRole("button", { name: "放弃更改" }).click();
    await expect(draw).toHaveCount(0);
    assert.equal(requests.length, 0);
    await page.getByRole("button", { name: "农场经营", exact: true }).click();
    assert.match(await page.locator(".pf-brief textarea").inputValue(), /三枚独立的农场物品图标/);
    assert.equal(requests.length, 0);
    for (const colorScheme of ["light", "dark"]) {
      await selectTheme(colorScheme);
      const nav = page.locator(".pf-navigation");
      await nav.screenshot({ path: ".pages-test/" + colorScheme + ".png" });
      assert(
        await nav
          .locator("svg")
          .evaluateAll((icons) => icons.length > 0 && icons.every((icon) => icon.getBBox().width > 0)),
      );
    }
    const links = page.locator(".pf-navigation a");
    assert.deepEqual(await links.allTextContents(), ["首页", "项目", "资产库", "MCP 接入", "模型与 Agent"]);
    for (const i of [1, 3, 4, 0]) {
      await links.nth(i).click();
      await page.locator(".pf-navigation a:nth-child(" + (i + 1) + ")[aria-current=page]").waitFor();
      if (i === 1) await page.locator(".pf-project-tile").first().waitFor();
    }
    const picker = page.locator(".pf-language-select");
    const draft = "Blue lantern · 青いランタン";
    await page.locator(".pf-brief textarea").fill(draft);
    for (const [locale, home] of [["ja","ホーム"], ["ko","홈"], ["es","Inicio"], ["pt-BR","Início"], ["ru","Главная"], ["en","Home"]]) {
      await picker.selectOption(locale);
      await page.locator('html[lang="' + locale + '"]').waitFor();
      assert.equal(await links.first().textContent(), home);
      assert.equal(await page.locator(".pf-brief textarea").inputValue(), draft);
    }
    await page.getByText("Play Abyss Blade", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Dungeon", exact: true }).click();
    assert.match(await page.locator(".pf-brief textarea").inputValue(), /Three forest ruin icons/);
    assert.equal(requests.length, 0);
    await page.locator(".pf-brief textarea").fill("test brief");
    await links.nth(4).click();
    for (const colorScheme of ["light", "dark"]) {
      await selectTheme(colorScheme);
      const colors = await page.locator(".pf-browser").evaluate(form => {
        const style = getComputedStyle(form);
        return [style.color, getComputedStyle(form.querySelector("input")).backgroundColor];
      });
      assert.deepEqual(colors, colorScheme === "light"
        ? ["rgb(24, 38, 59)", "rgb(238, 243, 247)"] : ["rgb(245, 246, 252)", "rgb(16, 20, 34)"]);
      await page.locator(".pf-browser").screenshot({ path: ".pages-test/model-" + colorScheme + ".png" });
    }
    await page.getByLabel("Base URL").fill("https://chat.example.invalid/v1");
    await page.getByLabel("Chat model", { exact: true }).fill("mock-chat");
    await page.getByLabel("API Key").fill(testKey);
    await page.getByText("Test and save").click();
    await page.getByText("Connected and configured.").waitFor();
    await links.first().click();
    await page.locator(".pf-brief textarea").fill("test brief");
    await page.locator(".pf-brief-submit").click();
    await page.getByLabel("Project name").fill("First project");
    assert.equal(await page.getByLabel("Asset brief").inputValue(), "test brief");
    await page.getByText("Create and generate").click();
    await page.locator(".pf-sprites img").waitFor();
    await page.getByText("Add assets").click();
    await page.locator(".pf-sprites img").nth(1).waitFor();
    assert.equal(requests.length, 3);
    const sprite = page.locator(".pf-sprites img").first();
    assert.deepEqual(await sprite.evaluate(async img => {
      await img.decode();
      const ctx = document.createElement("canvas").getContext("2d");
      ctx.drawImage(img, 0, 0);
      return [img.naturalWidth, img.naturalHeight, ...ctx.getImageData(16, 16, 1, 1).data];
    }), [32, 32, 255, 170, 34, 255]);
    await page.getByText("Add assets").click();
    await page.locator(".pf-browser [role=alert]").waitFor();
    assert.equal(await page.locator(".pf-sprites img").count(), 2);
    await download(".pf-sprites a");

    const brief = "Draw Bronze, Silver and Jade in the orchard";
    const item = (name, color) => ({ name, ops: [{ op: "rect", x: 3, y: 3, w: 24, h: 24, color }] });
    const leaveStudio = async () => {
      await links.nth(3).click();
      await page.locator('.pf-navigation a[href*="/integrations"][aria-current="page"]').waitFor();
      await page.getByLabel("Asset brief").waitFor({ state: "hidden" });
    };
    const projects = () => links.nth(1).click();
    const resultImage = name => page.locator(`.pf-sprites img[alt="${name}"]`);
    const visiblePng = async name => {
      const img = resultImage(name);
      await expect(img).toBeVisible();
      return img.evaluate(async node => {
        await node.decode();
        if (node.naturalWidth !== 48 || node.naturalHeight !== 48 || !node.src.startsWith("data:image/png;"))
          throw Error("Expected a 48 × 48 PNG");
        return node.src;
      });
    };
    const size = page.locator(".pf-browser-fields select");
    await size.selectOption("48");
    await page.getByLabel("Asset brief").fill(brief);
    await Promise.all([page.waitForRequest(endpoint), page.getByText("Add assets").click()]);
    await leaveStudio();
    await projects();
    await expect(page.locator(".pf-browser [role=status]")).toContainText("Generating… · First project");
    await expect(page.getByRole("button", { name: "Generating…", exact: true })).toBeDisabled();
    await expect(page.getByLabel("Project name")).toHaveValue("First project");
    await expect(page.getByLabel("Asset brief")).toHaveValue(brief);
    await expect(size).toHaveValue("48");
    assert.equal(requests.length, 5);
    await leaveStudio();
    finishMixed(JSON.stringify({ sprites: [
      item("Bronze", "#b56622"), item("Silver", "#ccc"), item("Jade", "#00aa77"),
    ] }));
    const partial = [["Coin"], ["Coin"], ["Bronze", "Jade"]];
    await expect.poll(storedBatches).toEqual(partial);
    await projects();
    const alert = page.locator(".pf-browser [role=alert]");
    await expect(alert).toContainText("Silver");
    await expect(resultImage("Silver")).toHaveCount(0);
    const bronze = await visiblePng("Bronze");
    const jade = await visiblePng("Jade");
    assert.notEqual(bronze, jade);
    await download('.pf-sprites a[download="Bronze.png"]');
    await page.locator(".pf-browser").screenshot({ path: ".pages-test/partial-batch.png" });
    assert.equal(requests.length, 5, "Retry must require an explicit action");

    const retryButton = page.getByRole("button", { name: "Retry failed", exact: true });
    await Promise.all([page.waitForRequest(endpoint), retryButton.press("Enter")]);
    await leaveStudio();
    assert.equal(requests.length, 6);
    const retryPrompt = JSON.stringify(requests[5]);
    assert.match(retryPrompt, /Silver/);
    assert.doesNotMatch(retryPrompt, /Bronze|Jade|orchard/);
    assert.match(retryPrompt, /48x48/);
    finishRetry(JSON.stringify({ sprites: [item("Silver", "#cccccc"), item("Bronze", "#000000")] }));
    const complete = [...partial, ["Silver"]];
    await expect.poll(storedBatches).toEqual(complete);
    await projects();
    await visiblePng("Silver");
    assert.equal(await visiblePng("Bronze"), bronze);
    assert.equal(await visiblePng("Jade"), jade);
    await expect(retryButton).toHaveCount(0);
    await expect(alert).toHaveCount(0);
    await expect(page.locator(".pf-sprites img")).toHaveCount(5);
    assert.equal(requests.length, 6);
    replies.push(JSON.stringify({ sprites: [item("Unsaved", "#998877")] }));
    await page.evaluate(() => {
      IDBObjectStore.prototype.add = () => { throw new DOMException("Full", "QuotaExceededError"); };
    });
    await page.getByText("Add assets").click();
    await expect(alert).toContainText("Unsaved.");
    await visiblePng("Unsaved");
    await download('.pf-sprites a[download="Unsaved.png"]');
    await expect(page.getByText("Add assets")).toBeDisabled();
    await page.reload();
    await expect(page.locator(".pf-sprites img")).toHaveCount(5);
    assert.equal(await page.getByLabel("API Key").inputValue(), "");
    assert.deepEqual(await storedBatches(), complete);
    assert.equal(requests.length, 7);
    await links.first().click();
    await page.locator(".pf-starter-link").click();
    await page.locator("canvas[data-ready=true]").waitFor();
    await page.keyboard.press("ArrowRight");
    await download('a[href$="godot.zip"]');
    await page.locator(".pf-recipe summary").click();
    await download(".pf-recipe a[download]");
    await page.locator('.pf-navigation a[href*="/library"]').click();
    await page.locator(".pf-library-art").first().waitFor();
    const tiles = JSON.parse(await readFile("pages-dist/samples/cards.json", "utf8")).filter(card => card.form === "tile");
    assert(tiles.length > 0);
    await page.locator('select[name="family"]').selectOption("tileset");
    await page.locator(".pf-library-filters button[type=submit]").click();
    await page.getByRole("link", { name: "Show individual tiles", exact: true }).click();
    await expect(page.locator('.pf-library-results-toolbar [role=status]')).toHaveText(tiles.length + " cards");
    await expect(page.locator('select[name="form"]')).toHaveValue("tile");
    await expect(page.locator('select[name="family"]')).toHaveValue("");
    await page.locator('select[name="form"]').selectOption("");
    await page.locator("select[name=motion]").selectOption("animated");
    await page.locator(".pf-library-filters button[type=submit]").click();
    await page.waitForURL(/motion=animated/);
    await page.locator(".pf-library-art").first().click();
    await page.locator(".pf-detail-formats input[value=gif]").waitFor({ state: "attached" });
    for (const format of ["gif", "png", "webp", "jpeg", "svg"]) {
      await page
        .locator(".pf-detail-formats label")
        .filter({ has: page.locator("input[value=" + format + "]") })
        .click();
      await download(".pf-detail-formats button[type=submit]");
    }
    await page.reload();
    await page.locator(".pf-detail-formats").waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(url);
    await page.locator(".pf-starter-link").waitFor();
    await page.setViewportSize({ width: 1280, height: 720 });
    const linksToGames = await page.locator("#games a").evaluateAll(cards => cards.map(card => card.href));
    assert.deepEqual(linksToGames, games.map(game => new URL("games/" + game + "/", url).href));
    for (const href of linksToGames) {
      await page.goto(href);
      const repoLink = page.locator("a.github");
      assert.equal(await repoLink.getAttribute("href"), "https://github.com/linyshdhhcb/PixelForge");
      assert.equal(await repoLink.getAttribute("target"), "_blank");
      assert(await repoLink.locator("svg").isVisible());
      await repoLink.click({ trial: true });
      await page.waitForFunction(() =>
        Array.from(document.querySelectorAll("canvas")).some((canvas) =>
          canvas.getContext("2d")?.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data[3] === 255
        )
      );
    }
    assert.deepEqual(failures, []);
    console.log("Pages smoke test passed");
  } catch (error) {
    const body = await page.locator("body").innerText({ timeout: 1500 }).catch(() => "");
    console.error(failures.slice(0, 12), body.slice(0, 350));
    throw error;
  }
} finally {
  await browser.close();
  server.close();
}

const path = require("node:path"),
  fs = require("node:fs"),
  assert = require("node:assert/strict");
const repo = process.cwd();
const { chromium } = require(path.join(repo, "web/node_modules/@playwright/test"));
const crypto = require("node:crypto");
const sharp = require(path.join(repo, "node_modules/sharp"));
const { spawn } = require("node:child_process");
const label = process.argv[2] ?? "home-v5";
assert(/^home-v[1-9][0-9]*$/.test(label));
const reopen = process.argv[3] === "--reopen";
const review = process.argv[4];
if (review) assert(["Pixelbolt", "Aseprite"].includes(review));
const root = path.join(repo, "artifacts/qa/asset-quality", review ? "04" : "02", label);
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
      PIXELFORGE_TRIAL_MAX_PLANNER_SESSIONS: "3",
      PIXELFORGE_STARTER_DATA: "0",
      PIXELFORGE_STRUCTURED_STILLS: reopen ? "0" : "1",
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
const firstRecord = path.join(root, "smoke.json");
const record = reopen ? path.join(root, "rollback.json") : firstRecord;
const state = fs.existsSync(firstRecord) ? JSON.parse(fs.readFileSync(firstRecord, "utf8")) : {};
const original = state.mcp;
if (reopen) {
  assert(state.url && original?.hash && original.hash === state.historical, "complete the initial download first");
  state.structuredStills = false;
}
const save = () => fs.writeFileSync(record, JSON.stringify(state, null, 2));
async function main() {
  for (const port of [34127, 34128]) {
    const server = require("node:net").createServer();
    await new Promise((resolve, reject) =>
      server.on("error", reject).listen(port, "127.0.0.1", () => server.close(resolve)),
    );
  }
  launch("bun", ["src/server/main.ts"], repo);
  if (!reopen) launch("bun", ["src/worker/main.ts"], repo);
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
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
  page.on("response", (r) => {
    if (r.status() >= 400) console.log("status", r.status(), new URL(r.url()).pathname.slice(-24));
  });
  try {
    await page.goto(web + "/");
    if (!state.url) {
      assert(!state.sent);
      const input = page.getByRole("textbox", { name: "描述你的游戏素材需求" });
      await input.fill(
        "请绘制一把原创 32 × 32 像素的旅行折扇作为静态背包道具。青竹扇骨打开，扇面是靛蓝缎布，上沿一条银色折边，扇钉垂下橙色穗子。透明底。",
      );
      const picker = page.locator('button[title^="像素引擎"]');
      if (await picker.count()) {
        await picker.click();
        await page.getByRole("option", { name: review || "Pixelbolt", exact: true }).click();
      }
      state.sent = true;
      save();
      await page.getByRole("button", { name: "创建项目" }).click();
      await page.waitForURL(/studio\/projects\/prj_/);
      state.url = page.url().slice(web.length);
      save();
    } else await page.goto(web + state.url);
    for (const when of ["created", "historical"]) {
      const btn = page.getByRole("button", { name: "下载图片", exact: true }).first();
      await btn.waitFor({ timeout: 540000 });
      state.url = page.url().slice(web.length);
      save();
      await page.screenshot({ path: path.join(root, (reopen ? "rollback-" : "") + when + ".png") });
      const [dl] = await Promise.all([page.waitForEvent("download"), btn.click()]);
      const bytes = fs.readFileSync(await dl.path());
      const meta = await sharp(bytes).metadata();
      assert(meta.width === 32 && meta.height === 32 && meta.hasAlpha);
      const hash = crypto.createHash("sha256").update(bytes).digest("hex");
      if (state.created) assert.equal(hash, state.created);
      state[when] = hash;
      save();
      console.log(when, hash);
      if (when === "created") {
        await page.goto(web + "/");
        await page.goto(web + state.url);
      }
    }
    const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
    const { StdioClientTransport } = require("@modelcontextprotocol/sdk/client/stdio.js");
    const project = state.url.match(/prj_[a-z0-9]+/)[0];
    const client = new Client({ name: "quality-check", version: "1" });
    const transport = new StdioClientTransport({
      command: "bun",
      args: ["--no-env-file", "src/client/mcp.ts"],
      env: { PATH: process.env.PATH, PIXELFORGE_MCP_PROJECT_ID: project, PIXELFORGE_API_ORIGIN: api },
    });
    await client.connect(transport);
    try {
      const call = async (name, args) => {
        const r = await client.callTool({ name, arguments: args });
        assert(!r.isError, name);
        return JSON.parse(r.content[0].text);
      };
      const list = await call("asset.search", {});
      assert.equal(list.total, 1);
      const asset = list.assets[0];
      const detail = await call("asset.get", { assetId: asset.id });
      assert.equal(detail.asset.approvedRevisionId, asset.revisionId);
      const revision = detail.revisions.find((r) => r.id === asset.revisionId);
      assert(revision.files.some((f) => f.id === asset.coverFileId));
      if (review) {
        const { engineVersion, recipe } = revision.technicalReport;
        assert(engineVersion.endsWith("+structure.5+look.1"));
        assert.equal(recipe.engine, review.toLowerCase());
        const audit = recipe.visualAudit;
        assert.equal(audit.adopted, state.created);
        assert.equal(audit.request.engine,engineVersion);
        assert(audit.request.sheet && audit.decision);
        state.visual = { source:audit.request.source, sheet:audit.request.sheet, status:audit.status, elapsedMs:audit.elapsedMs };
        if (audit.status !== "applied") assert.equal(audit.request.source,state.created);
      } else assert(revision.technicalReport.engineVersion.endsWith("+structure." + Math.min(Number(label.slice(6)), 5)));
      const download = await call("asset.download", { fileId: asset.coverFileId, format: "png" });
      const url = new URL(download.downloadUrl, api);
      assert.equal(url.origin, api);
      const bytes = await fetch(url).then((r) => r.arrayBuffer());
      assert.equal(crypto.createHash("sha256").update(Buffer.from(bytes)).digest("hex"), state.created);
      state.mcp = {
        assetId: asset.id,
        revisionId: asset.revisionId,
        fileId: asset.coverFileId,
        engine: revision.technicalReport.engineVersion,
        hash: state.created,
      };
      if (reopen) assert.deepEqual(state.mcp, original);
      save();
      console.log(state.mcp);
    } finally {
      await client.close();
    }
  } catch (e) {
    await page.screenshot({ path: path.join(root, "error.png") });
    throw e;
  } finally {
    await browser.close();
  }
}
main()
  .catch((e) => {
    console.error(e.message.slice(0, 300));
    process.exitCode = 1;
  })
  .finally(() => children.forEach((p) => p.kill()));

import path from "node:path";
import fs from "node:fs";
import assert from "node:assert/strict";
import { Database } from "bun:sqlite";
import { openStudio } from "@/server/studio";
import { loadConfig } from "@/server/config";
import { readSettings, saveSettings } from "@/server/runtime-settings";
import { buildApi } from "@/server/api";
import { JobRunner } from "@/server/jobs/runner";
import { runMigrations } from "../../../scripts/migrate";
import { PixelForgeClient } from "@/client";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { canonicalDigest } from "@/domain/canonical-json";
import { decode } from "fast-png";
const qa = path.resolve("artifacts/qa/asset-quality"),
  dir = path.join(qa, "11/live");
for (const k of Object.keys(process.env)) if (/^(OPENAI_|PIXELFORGE_)/.test(k)) delete process.env[k];
const live = process.argv[2] === "--generate";
const generated = path.join(dir, "result.json");
Object.assign(process.env, {
  PIXELFORGE_DATA_DIR: path.join(dir, "data"),
  PIXELFORGE_LOG_DIR: path.join(dir, "logs"),
  PIXELFORGE_STARTER_DATA: "1",
  PIXELFORGE_TRIAL_MAX_PLANNER_SESSIONS: "6",
});
await runMigrations();
const ctx = openStudio(),
  api = buildApi(ctx),
  { db } = ctx;
const origin = await api.listen({ host: "127.0.0.1", port: 0 });
const sdk = (p) => new PixelForgeClient(p, origin),
  info = await sdk("prj_local").invoke("starter.info", {});
const p = info.demo.projectId,
  from = db.get("select approved_revision_id id from assets where project_id=:p and name='A0346 存档祭坛'", { p }).id;
async function equivalent(scope, name, args) {
  const env = { PIXELFORGE_API_ORIGIN: origin, PIXELFORGE_MCP_PROJECT_ID: scope };
  const client = new Client({ name: "starter-proof", version: "1.0.0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ["src/client/mcp.ts"], env }));
  try {
    const result = await sdk(scope).invoke(name, args);
    const cli = Bun.spawn([process.execPath, "src/client/cli.ts", scope, name, JSON.stringify(args)], {
      env,
      stdout: "pipe",
      stderr: "pipe",
    });
    const msg = await new Response(cli.stdout).text();
    assert.equal(await cli.exited, 0);
    const tool = await client.callTool({ name, arguments: args });
    assert(!tool.isError);
    assert.deepEqual(JSON.parse(msg), result);
    assert.deepEqual(JSON.parse(tool.content[0].text), result);
    console.log(name, "SDK CLI MCP OK");
  } finally {
    await client.close();
  }
}
const signature = () =>
  canonicalDigest(
    db.all(
      "select r.*,a.approved_revision_id from asset_revisions r join assets a on a.id=r.asset_id where a.project_id=:p order by r.id",
      { p },
    ),
  );
try {
  if (!live) {
    await equivalent("prj_local", "starter.info", {});
    await equivalent(p, "starter.scene", {});
    await equivalent(p, "recipe.view", { revisionId: from });
    await equivalent(p, "recipe.download", { revisionId: from });
    assert.equal(db.get("select count(*) n from jobs").n, 0);
  } else {
    if (fs.existsSync(generated) || db.get("select 1 from jobs")) throw Error("Inspect existing attempt before retry");
    // Only reuse the already configured local ACP command. Never copy credentials.
    const qaConfig = loadConfig({ PIXELFORGE_DATA_DIR: path.join(qa, "10/local-data") });
    const source = openStudio({ config: qaConfig, skipMigrationCheck: true });
    const selection = readSettings(source).agent;
    source.db.close();
    assert.equal(selection.mode, "local");
    saveSettings(ctx, { agent: selection, revision: null });
    const before = signature(),
      draft = await sdk(p).invoke("recipe.copy", { revisionId: from });
    const response = await api.inject({
      method: "POST",
      url: "/api/v1/projects/launch",
      headers: { "idempotency-key": crypto.randomUUID() },
      payload: {
        name: "配方复用 · 茶青瓷壶",
        pixelEnginePreference: "pixelbolt",
        autoGenerate: true,
        brief: {
          locale: "zh-CN",
          productionMode: "agent",
          prompt: draft.request + " 保留壶嘴和提梁的辨识度，改作深青釉色，壶肩加金色鱼鳞纹，只创作这一个静态道具。",
        },
      },
    });
    assert.equal(response.statusCode, 201);
    const id = response.json().project.id;
    assert.notEqual(id, p);
    const runner = new JobRunner(ctx, { workerId: "recipe-proof", heartbeatMs: 1200 });
    const jobs = () =>
      db.all("select id,state,kind,stage,json_extract(error_json,'$.code') error from jobs where project_id=:p", {
        p: id,
      });
    const start = Date.now();
    for (let loop = 0; loop < 20; loop++) {
      if (!(await runner.runOnce())) break;
      console.log(JSON.stringify(jobs()));
    }
    assert.equal(signature(), before);
    const items = db.all(
      "select r.id,f.id file,f.blob_sha256 sha from asset_revisions r join revision_files f on f.revision_id=r.id where r.project_id=:id and r.status='approved' and f.role='normalized'",
      { id },
    );
    assert.equal(items.length, 1);
    const download = await sdk(id).image({ fileId: items[0].file, format: "png" });
    assert(download.ok);
    const bytes = new Uint8Array(await download.arrayBuffer());
    assert.equal(new Bun.CryptoHasher("sha256").update(bytes).digest("hex"), items[0].sha);
    const { width, height } = decode(bytes);
    assert(width > 0 && height > 0);
    fs.writeFileSync(path.join(dir, "candidate.png"), bytes);
    fs.writeFileSync(
      generated,
      JSON.stringify(
        {
          source: p,
          from,
          draftId: draft.draftId,
          id,
          before,
          after: signature(),
          jobs: jobs(),
          width,
          height,
          items,
          sessions: db.get("select units from trial_counters where key='planner'")?.units,
          ms: Date.now() - start,
        },
        null,
        2,
      ),
    );
    console.log("verified", id, width, height);
  }
} finally {
  await api.close();
  db.close();
}

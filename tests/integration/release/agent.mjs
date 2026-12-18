import path from "node:path";
import fs from "node:fs";
import assert from "node:assert/strict";
import { openStudio } from "@/server/studio";
import { loadConfig } from "@/server/config";
import { readSettings, saveSettings } from "@/server/runtime-settings";
import { buildApi } from "@/server/api";
import { remainingRetryBudget } from "@/server/jobs/retry-budget";
import { JobRunner } from "@/server/jobs/runner";
import { runMigrations } from "../../../scripts/migrate";
import { PixelForgeClient } from "@/client";
import { getRevision, reviewRevision } from "@/server/catalog/assets";
import { hash } from "@/server/starter/official";
import { decode } from "fast-png";
const [mode, command] = process.argv.slice(2);
assert(["builtin", "local"].includes(mode));
assert(["generate", "edit", "inspect", "download", "retry"].includes(command));
const trial = process.argv[4] ?? "release";
assert(/^[a-z0-9-]{1,25}$/.test(trial));
assert(
  fs.existsSync("../../10/local-data/studio.sqlite") && fs.existsSync("tests/integration/release/checkout.mjs"),
  "Use the isolated QA checkout",
);
const dir = path.resolve("../" + trial + "-agent-" + mode);
const local = mode === "local";
for (const k of Object.keys(process.env))
  if (k.startsWith("PIXELFORGE_") || (local && k.startsWith("OPENAI_"))) delete process.env[k];
if (!local) assert(process.env.OPENAI_API_KEY && process.env.OPENAI_MODEL);
Object.assign(process.env, {
  PIXELFORGE_DATA_DIR: path.join(dir, "data"),
  PIXELFORGE_LOG_DIR: path.join(dir, "logs"),
  PIXELFORGE_STARTER_DATA: "0",
  PIXELFORGE_CONVERSATION_EDITS: "1",
  PIXELFORGE_STRUCTURED_STILLS: "1",
  PIXELFORGE_TRIAL_MAX_PLANNER_SESSIONS: "7",
});
await runMigrations();
const ctx = openStudio(),
  api = buildApi(ctx),
  { db } = ctx;
const origin = await api.listen({ host: "127.0.0.1", port: 0 });
const evidence = path.join(dir, "proof.json");
const proof = fs.existsSync(evidence)
  ? JSON.parse(fs.readFileSync(evidence))
  : { mode, model: local ? "Codex ACP" : process.env.OPENAI_MODEL, started: Date.now() };
const runner = new JobRunner(ctx, { workerId: "release-verify", heartbeatMs: 1200 });
const jobs = () =>
  db.all("select id,kind,state,stage,execution_duration_ms ms,json_extract(error_json,'$.code') code from jobs");
const record = () => {
  proof.sessions = db.get("select units from trial_counters where key='planner'")?.units;
  proof.jobs = jobs();
  proof.plans = db.all("select id,model_id from asset_plans");
  fs.writeFileSync(evidence, JSON.stringify(proof, null, 2));
  console.log(JSON.stringify({ sessions: proof.sessions, jobs: proof.jobs.map((j) => [j.state, j.stage, j.code]) }));
};
const work = async () => {
  for (let i = 0; i < 15; i++) {
    if (!(await runner.runOnce())) break;
    record();
  }
};
const post = async (url, payload) => {
  const r = await api.inject({ method: "POST", url, payload, headers: { "idempotency-key": crypto.randomUUID() } });
  if (r.statusCode >= 400) throw Error("HTTP " + r.statusCode + " " + r.json().code);
  return r.json();
};
async function download(rev, tag) {
  const f = rev.files.find((f) => f.role === "normalized");
  const r = await new PixelForgeClient(proof.projectId, origin).image({ fileId: f.id, format: "png" });
  assert(r.ok);
  const bytes = new Uint8Array(await r.arrayBuffer());
  assert.equal(hash(bytes), f.sha256);
  const { width, height } = decode(bytes);
  assert.equal(width, 32);
  assert.equal(height, 32);
  fs.writeFileSync(path.join(dir, tag + ".png"), bytes);
  return { revisionId: rev.id, fileId: f.id, sha: f.sha256, width, height };
}
try {
  if (command === "generate") {
    assert(!proof.projectId && !jobs().length, "Inspect an existing submission before retrying");
    if (local) {
      const source = openStudio({
        config: loadConfig({ PIXELFORGE_DATA_DIR: path.resolve("../../10/local-data") }),
        skipMigrationCheck: true,
      });
      const agent = readSettings(source).agent;
      source.db.close();
      assert.equal(agent.mode, "local");
      saveSettings(ctx, { agent, revision: null });
    }
    assert.equal(readSettings(ctx).agent.mode, mode);
    const result = await post("/api/v1/projects/launch", {
      name: "Market courier flask",
      pixelEnginePreference: "pixelbolt",
      autoGenerate: true,
      brief: {
        locale: "zh-CN",
        productionMode: "agent",
        prompt:
          "只画一个 32×32 像素的静态游戏道具，透明背景。一只短颈圆腹的青釉旅行水壶，有清晰的深棕软木塞、浅色高光与金色肩箍，深色描边，左上方光照。单张，不要场景、动画或额外变体。",
      },
    });
    proof.projectId = result.project.id;
    record();
    await work();
  }
  if (command === "retry") {
    const failed = jobs().filter((j) => j.state === "failed" && j.code === "provider_rejected");
    assert.equal(failed.length, 1);
    assert(proof.projectId && (!proof.retried || failed[0].ms !== proof.retried.ms));
    const job = ctx.queue.getForProject(proof.projectId, failed[0].id);
    const additionalModelRuns = remainingRetryBudget(db, job)?.additional ?? 0;
    assert(additionalModelRuns <= 1 && proof.sessions < 7);
    ctx.queue.retry(proof.projectId, failed[0].id, { additionalModelRuns });
    (proof.retries ??= proof.retried ? [proof.retried] : []).push(failed[0]);
    proof.retried = failed[0];
    record();
    await work();
  }
  if ((command === "retry" && !proof.editId) || command === "generate") {
    const row = db.get(
      "select id,approved_revision_id r from assets where project_id=:p and approved_revision_id is not null",
      { p: proof.projectId },
    );
    assert(row, "no approved output");
    proof.assetId = row.id;
    const rev = getRevision(db, proof.projectId, row.r);
    proof.engine = rev.technicalReport.engineVersion;
    proof.original = await download(rev, "original");
    console.log(proof.engine);
  }
  if (command === "edit") {
    assert(proof.original && !proof.editId);
    const id = proof.original.revisionId;
    const planned = await post("/api/v1/projects/" + proof.projectId + "/assets/" + proof.assetId + "/revision-plans", {
      sourceRevisionId: id,
      instruction: "只把棕色软木塞改成红色瓶塞，保留壶身、提亮、外轮廓与画布布局。",
      protect: "青釉壶身和肩箍",
      edit: { version: "parts/1", expectedActiveRevisionId: id, lockedParts: [] },
      autoGenerate: true,
    });
    proof.editId = planned.id;
    record();
    await work();
  }
  if (command === "download" || command === "edit" || (command === "retry" && proof.editId)) {
    const r = db.get("select candidate_revision_id id from workspace_revision_plans where id=:id", {
      id: proof.editId,
    });
    assert(r?.id, "no candidate");
    const rev = getRevision(db, proof.projectId, r.id);
    assert.equal(rev.technicalReport.workspaceEdit.machinePassed, true);
    assert.notEqual(rev.files.find((f) => f.role === "normalized").sha256, proof.original.sha);
    if (rev.status !== "approved")
      reviewRevision(db, ctx.clock, {
        projectId: proof.projectId,
        assetId: proof.assetId,
        revisionId: r.id,
        decision: "approve",
        reason: null,
        expectedActiveRevisionId: proof.original.revisionId,
      });
    proof.modified = await download(getRevision(db, proof.projectId, r.id), "modified");
    assert.equal(
      (await download(getRevision(db, proof.projectId, proof.original.revisionId), "original")).sha,
      proof.original.sha,
    );
    proof.completed = Date.now();
  }
} finally {
  record();
  await api.close();
  db.close();
}

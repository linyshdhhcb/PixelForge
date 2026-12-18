import path from "node:path";
import assert from "node:assert/strict";
import { mkdirSync, cpSync, existsSync, copyFileSync, writeFileSync } from "node:fs";
import { Database } from "bun:sqlite";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { openStudio } from "@/server/studio";
import { JobRunner } from "@/server/jobs/runner";
import { buildApi } from "@/server/api";
import { PixelForgeClient } from "@/client";
import { readZip } from "@/lib/zip";
import { target } from "@/contracts/godot-scene";
import type { SceneSnapshot } from "@/contracts/scene-preview";
import { load, save, sha } from "../../benchmarks/bench/base";
const root = path.resolve("artifacts/qa/asset-quality/10"),
  old = path.resolve(root, "../09/preview"),
  dir = path.join(root, "local-data");
const file = (name: string) => path.join(root, name);
if (!existsSync(path.join(dir, "studio.sqlite"))) {
  mkdirSync(dir, { recursive: true });
  const db = new Database(path.join(old, "local-data/studio.sqlite"), { readonly: true });
  try {
    db.query("VACUUM INTO ?").run(path.join(dir, "studio.sqlite"));
  } finally {
    db.close();
  }
  cpSync(path.join(old, "local-data/blobs"), path.join(dir, "blobs"), { recursive: true });
  copyFileSync(path.join(old, "local-data/.runtime-settings-key"), path.join(dir, ".runtime-settings-key"));
}
process.env.PIXELFORGE_DATA_DIR = dir;
process.env.PIXELFORGE_LOG_DIR = file("logs");
process.env.PIXELFORGE_STARTER_DATA = "0";
process.env.PIXELFORGE_GODOT_SCENE = "1";
const studio = openStudio(),
  api = buildApi(studio);
const origin = await api.listen({ host: "127.0.0.1", port: 0 });
const project = load<SceneSnapshot>(path.join(old, "spring.json")).projectId;
const env = { PIXELFORGE_API_ORIGIN: origin, PIXELFORGE_MCP_PROJECT_ID: project };
const mcp = new Client({ name: "godot-test", version: "1.0.0" }),
  sdk = new PixelForgeClient(project, origin);
const runner = new JobRunner(studio, { workerId: "godot", heartbeatMs: 1200 });
const run = process.argv[2] ?? "native";
assert(/^[a-z0-9_-]+$/.test(run));
const reports = [];
try {
  await mcp.connect(new StdioClientTransport({ command: process.execPath, args: ["src/client/mcp.ts"], env }));
  for (const tag of ["spring", "autumn"]) {
    const s = load<SceneSnapshot>(path.join(old, tag + ".json"));
    const arg = { profile: target, setId: s.setId };
    const prep = await sdk.invoke("scene.prepare", arg);
    assert.equal(prep.snapshot, s.digest);
    assert.equal(prep.revisionIds.length, 25);
    const key = "native-" + run + "-" + tag;
    const input = { ...arg, interaction: prep.interaction, digest: prep.digest, idempotencyKey: key };
    await assert.rejects(sdk.invoke("scene.export", { ...input, digest: "0".repeat(64) }), { status: 409 });
    const { export: pack } = await sdk.invoke("scene.export", input);
    const cli = Bun.spawn([process.execPath, "src/client/cli.ts", project, "scene.export", JSON.stringify(input)], {
      env,
      stdout: "pipe",
      stderr: "pipe",
    });
    const text = await new Response(cli.stdout).text();
    assert.equal(await cli.exited, 0);
    assert.equal(JSON.parse(text).export.id, pack.id);
    const tool = await mcp.callTool({ name: "scene.export", arguments: input });
    assert(!tool.isError && JSON.stringify(tool.content).includes(pack.id));
    process.env.PIXELFORGE_GODOT_SCENE = "0";
    await assert.rejects(sdk.invoke("scene.prepare", arg));
    for (let i = 0; i < 15; i++) {
      const row = studio.queue.get(pack.jobId!)!;
      if (!["queued", "running"].includes(row.state)) break;
      if (!(await runner.runOnce())) await Bun.sleep(300);
    }
    const item = (await sdk.invoke("export.get", { exportId: pack.id })).export;
    if (item.state !== "ready") {
      console.log(item.error, studio.queue.get(pack.jobId!)?.error_json);
      throw Error(item.state);
    }
    const resp = await fetch(origin + "/api/v1/projects/" + project + "/exports/" + item.id + "/download");
    assert(resp.ok);
    const zip = new Uint8Array(await resp.arrayBuffer());
    assert.equal(sha(zip), item.zipSha256);
    const contents = readZip(zip);
    assert(!contents.paths.includes("qa/replay.gd"));
    const out = file(run + "/" + tag);
    assert(!existsSync(out), "use a fresh run label");
    mkdirSync(out, { recursive: true });
    writeFileSync(out + ".zip", zip);
    for (const name of contents.paths) {
      const full = path.resolve(out, name);
      assert(full.startsWith(out + path.sep));
      mkdirSync(path.dirname(full), { recursive: true });
      writeFileSync(full, contents.read(name));
    }
    const native = JSON.parse(new TextDecoder().decode(contents.read("scene-manifest.json")));
    assert.equal(native.digest, prep.digest);
    assert.equal(native.snapshot, s.digest);
    assert.equal(native.revisions.length, 25);
    reports.push({
      tag,
      run,
      id: item.id,
      jobId: item.jobId,
      setId: s.setId,
      digest: prep.digest,
      sha: item.zipSha256,
      files: contents.paths.length,
      snapshot: s.digest,
      manifest: sha(contents.read("scene-manifest.json")),
    });
    console.log(reports.at(-1));
    process.env.PIXELFORGE_GODOT_SCENE = "1";
  }
  save(file(run + "/results.json"), reports);
} finally {
  await mcp.close();
  await api.close();
  studio.db.close();
}

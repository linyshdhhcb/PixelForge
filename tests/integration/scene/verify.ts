import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { PixelForgeClient } from "@/client";
import { buildApi } from "@/server/api";
import { openStudio } from "@/server/studio";
import { readFileSync } from "node:fs";
import path from "node:path";
import { decode } from "fast-png";
import { load, save, sha } from "../../benchmarks/bench/base";
import { replay, type Control } from "@/domain/scenes/playback";
import type { SceneSnapshot } from "@/contracts/scene-preview";
const dir = path.resolve("artifacts/qa/asset-quality/09/preview");
const file = (n: string) => path.join(dir, n);
process.env.PIXELFORGE_DATA_DIR = file("local-data");
process.env.PIXELFORGE_LOG_DIR = file("logs");
process.env.PIXELFORGE_STARTER_DATA = "0";
const app = openStudio(),
  api = buildApi(app),
  origin = await api.listen({ host: "127.0.0.1", port: 0 });
const project = load<SceneSnapshot>(file("spring.json")).projectId;
const env = { PIXELFORGE_API_ORIGIN: origin, PIXELFORGE_MCP_PROJECT_ID: project };
const mcp = new Client({ name: "scene-test", version: "1.0.0" });
const sdk = new PixelForgeClient(project, origin);
const commands: { input: Control; ms: number }[] = [],
  marks: number[] = [];
function add(input: Control, ms: number, mark = false) {
  if (mark) marks.push(commands.length);
  commands.push({ input, ms });
}
function move(input: Control, n: number) {
  add(input, n * 16, true);
  add("stop", 0);
}
move("N", 48);
move("E", 160);
move("W", 23);
move("N", 10);
move("W", 24);
move("N", 31);
move("E", 24);
move("W", 64);
move("N", 9);
add("interact", 0);
add("interact", 290, true);
add("stop", 3200);
for (const d of ["E", "W", "S", "N"] as const) {
  move(d, 1);
  add("cast", 0);
  add("cast", 210, true);
  add("stop", 2000, true);
}
const reports = [];
try {
  await mcp.connect(new StdioClientTransport({ command: process.execPath, args: ["src/client/mcp.ts"], env }));
  for (const tag of ["spring", "autumn"]) {
    const snap = load<SceneSnapshot>(file(tag + ".json")),
      input = { setId: snap.setId };
    const cli = Bun.spawn([process.execPath, "src/client/cli.ts", project, "scene.get", JSON.stringify(input)], {
      env,
      stdout: "pipe",
      stderr: "pipe",
    });
    const cliData = JSON.parse(await new Response(cli.stdout).text());
    assert.equal(await cli.exited, 0);
    assert.equal(cliData.snapshot.digest, snap.digest);
    const result = await mcp.callTool({ name: "scene.get", arguments: input });
    assert(!result.isError && JSON.stringify(result.content).includes(snap.digest));
    process.env.PIXELFORGE_SCENE_PREVIEW = "0";
    const rollback = await sdk.invoke("scene.get", input);
    assert(!rollback.enabled && rollback.snapshot.digest === snap.digest);
    process.env.PIXELFORGE_SCENE_PREVIEW = "1";
    const on = await sdk.invoke("scene.get", input);
    assert(on.enabled && on.snapshot.digest === snap.digest);
    await assert.rejects(
      new PixelForgeClient("prj_ffffffffffffffffffffffffffffffff", origin).invoke("scene.get", input),
      { status: 404 },
    );
    const bad = await api.inject({
      url: "/api/v1/projects/" + project + "/scene?setId=" + snap.setId,
      headers: { "x-pixelforge-public-proxy": "1" },
    });
    assert(bad.statusCode >= 400);
    const files = [snap.board, snap.interaction, snap.spell, ...snap.objects, ...Object.values(snap.moves)];
    for (const f of files) {
      const img = new Uint8Array(await (await sdk.image({ fileId: f.fileId })).arrayBuffer());
      const png = decode(img);
      assert.equal(sha(img), f.sha256);
      assert.deepEqual([png.width, png.height], f.size);
    }
    const trace = replay(snap, commands);
    assert.equal(trace.filter((v) => v.input === "cast" && v.accepted).length, 4);
    assert.equal(trace.filter((v) => v.input === "interact" && v.accepted).length, 1);
    const replayFile = file(tag + "-trace.json");
    save(replayFile, { digest: snap.digest, commands, marks, trace });
    for (const mode of ["mobile", "desktop"]) {
      const run = load<{ digest: string; tag: string; seq: ReturnType<typeof replay> }[]>(
        file(mode + "-runs.json"),
      ).find((r) => r.tag === tag)!;
      assert.equal(run.digest, snap.digest);
      const seq = run.seq;
      assert.equal(seq.length, marks.length + 1);
      for (const [n, ix] of marks.entries()) {
        const ref = trace[ix]!,
          observed = seq[n + 1]!;
        for (const key of [
          "foot",
          "action",
          "direction",
          "hit",
          "casts",
          "rings",
          "interaction",
          "revision",
          "frame",
        ] as const)
          assert.deepEqual(observed[key], ref[key], mode + " " + tag + " " + n + " " + key);
        assert(Math.abs(observed.time - seq[0]!.time - ref.time) < 0.01);
      }
    }
    reports.push({
      tag,
      images: files.length,
      checks: marks.length,
      commands: commands.length,
      sha: sha(readFileSync(replayFile)),
      digest: snap.digest,
      id: snap.setId,
    });
  }
  console.log(reports);
  save(file("verified.json"), reports);
} finally {
  await mcp.close();
  await api.close();
  app.db.close();
}

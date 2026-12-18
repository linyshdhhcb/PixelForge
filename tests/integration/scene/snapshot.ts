import path from "node:path";
import { mkdirSync, cpSync, existsSync, copyFileSync } from "node:fs";
import { Database } from "bun:sqlite";
import { openStudio } from "@/server/studio";
import { buildApi } from "@/server/api";
import { sceneSnapshot } from "@/server/project-workspace/scene/snapshot";
import { load, save } from "../../benchmarks/bench/base";
import { commands } from "@/client";
import assert from "node:assert/strict";
const root = path.resolve("artifacts/qa/asset-quality/09/preview"),
  old = path.resolve(root, "../../08/live-1"),
  dir = path.join(root, "local-data");
const file = (name: string) => path.join(root, name);
if (!existsSync(dir)) {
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
const studio = openStudio(),
  api = buildApi(studio);
const { project, items } = load<{ project: string; items: { revisionId: string }[] }>(path.join(old, "expected.json"));
const { stats } = load<{ stats: { id: string; package: string }[] }>(path.join(old, "verified.json"));
try {
  for (const [i, m] of stats.entries()) {
    const snap = await sceneSnapshot(studio, project, { setId: m.id });
    assert.equal(snap.manifest, m.package);
    assert.equal(snap.interaction.revisionId, items[2]!.revisionId);
    console.log(i, snap.digest, snap.integrity, snap.interaction.planId);
    save(file(i ? "autumn.json" : "spring.json"), snap);
    const url = "/api/v1/projects/" + project + commands["scene.get"].parse({ setId: m.id }).path;
    const result = await api.inject({ url });
    assert.equal(result.statusCode, 200);
    assert.equal(result.json().snapshot.digest, snap.digest);
    const missing = await api.inject({ url: url + "&interaction=rev_missing" });
    assert(missing.statusCode >= 400);
  }
} finally {
  await api.close();
  studio.db.close();
}

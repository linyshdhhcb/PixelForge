import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildApi } from "@/server/api";
import { rasterIR } from "@/contracts/asset-ir";
import { readPngInfo } from "@/lib/media/png";
import { fixture } from "@/server/generation/engines/derived-fixture";
import { snapshotReader } from "@/server/api/snapshot-reader";
import { createAsset } from "@/server/catalog/assets";
import { createProject } from "@/server/catalog/projects";
import { loadConfig } from "@/server/config";
import { migrate } from "@/server/db/migrate";
import { openStudio, type Studio } from "@/server/studio";

async function isolated(run: (studio: Studio) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "pf-http-"));
  const config = loadConfig({ PIXELFORGE_DATA_DIR: root, PIXELFORGE_LOG_DIR: join(root, "logs") });
  const studio = openStudio({ config, skipMigrationCheck: true });
  try {
    migrate(studio.db);
    await run(studio);
  } finally {
    studio.db.close();
    await rm(root, { recursive: true, force: true });
  }
}

test("bulk PNG pickers respect project, approval, license, raster identity and archive state", () => isolated(async studio => {
  const { db, clock } = studio;
  const project = createProject(db, clock, { name: "motion" }).id;
  const other = createProject(db, clock, { name: "other" }).id;
  const png = await Bun.file("demos/yimu-xiantian/assets/I001.png").bytes();
  const { width, height } = readPngInfo(png)!;
  const file = await studio.blobs.putBytes(png);
  const revision = await fixture(studio, project, file, width, height);
  await fixture(studio, other, file, width, height);
  const api = buildApi(studio);
  const path = "/api/v1/projects/" + project + "/generation/";
  const sources = async () => (await api.inject(path + "tool-sources")).json().sources;
  const clips = async () => (await api.inject(path + "motion-sets")).json().clips;
  const report = (sha: string, status: string) => {
    const raster = rasterIR({ width, height, pivot: [1, 1], preview: { kind: "animation",
      frames: [{ name: "one", rect: [0, 0, width, height], durationMs: 70 }] } }, sha);
    const spec = { key: "hero", name: "Hero", profile: "character", variant: { key: "walk", direction: "N" } };
    db.run("UPDATE asset_revisions SET technical_report_json=:json WHERE id=:revision", {
      revision, json: JSON.stringify({ raster, spec, qa: { license: { status } } }),
    });
  };
  try {
    expect(await sources()).toMatchObject([{ id: revision, width, height }]);
    const denied = await api.inject({ url: path + "tool-sources", headers: { "x-pixelforge-public-proxy": "1" } });
    expect(denied.statusCode).toBe(422);
    expect(denied.json().code).toBe("capability_missing");
    report("0".repeat(64), "blocked");
    expect(await sources()).toEqual([]);
    expect(await clips()).toEqual([]);
    report(file.sha256, "ok");
    expect(await clips()).toMatchObject([{ revisionId: revision, identity: "hero", clip: { duration: 70 } }]);
    db.run("UPDATE assets SET approved_revision_id=NULL WHERE project_id=:project", { project });
    expect(await clips()).toEqual([]);
    expect(await sources()).toEqual([]);
    db.run("UPDATE assets SET archived_at=:now, approved_revision_id=:revision WHERE project_id=:project",
      { project, revision, now: clock.now().toISOString() });
    expect(await sources()).toEqual([]);
    expect(await clips()).toEqual([]);
  } finally { await api.close(); }
}));

test("read snapshots ignore log inserts but reject stale or uncommitted state", () => isolated(async studio => {
  const { db, clock } = studio;
  const project = createProject(db, clock, { name: "first" });
  let reads = 0;
  const read = snapshotReader(studio, (key: string) => {
    reads++;
    return db.get<{ name: string }>("SELECT name FROM projects WHERE id=:key", { key })?.name;
  });
  expect(read(project.id)).toBe("first");
  studio.telemetry.write("api", "api.request", { traceId: "1".repeat(32) });
  expect(read(project.id)).toBe("first");
  expect(reads).toBe(1);
  expect(() => db.transaction(() => {
    db.run("UPDATE projects SET name='rollback'");
    expect(read(project.id)).toBe("rollback");
    throw new Error("rollback");
  })).toThrow("rollback");
  expect(read(project.id)).toBe("first");
  db.run("UPDATE projects SET name='local'");
  expect(read(project.id)).toBe("local");
  const worker = openStudio({ config: studio.config });
  try {
    worker.db.run("UPDATE projects SET name='other'");
    expect(read(project.id)).toBe("other");
  } finally { worker.db.close(); }
}));

test("cached results retain request checks, independent trace IDs, project scope and pagination", () => isolated(async studio => {
  const { db, clock } = studio;
  const app = buildApi(studio);
  const p = createProject(db, clock, { name: "A" });
  const other = createProject(db, clock, { name: "B" });
  const path = "/api/v1/projects/" + p.id;
  const search = path + "/assets/search?limit=1";
  const create = (projectId: string, name: string) => createAsset(db, clock, { projectId, family: "item", kind: "misc", name });
  try {
    const first = await app.inject("/api/v1/projects");
    const second = await app.inject({ url: "/api/v1/projects", headers: { "x-pixelforge-public-proxy": "1" } });
    expect(first.json().canManage).toBe(true);
    expect(second.json().canManage).toBe(false);
    expect(first.headers["x-pixelforge-trace-id"]).not.toBe(second.headers["x-pixelforge-trace-id"]);
    expect((await app.inject({ url: "/api/v1/projects", headers: { host: "invalid.example" } })).statusCode).toBe(403);
    expect((await app.inject(search)).json().total).toBe(0);
    const a = create(p.id, "apple");
    create(p.id, "pine");
    create(other.id, "other");
    expect((await app.inject(search)).json().total).toBe(2);
    expect((await app.inject(search + "&q=apple")).json().assets[0].id).toBe(a.id);
    expect((await app.inject(search + "&page=9")).json()).toMatchObject({ total: 2, page: 9, assets: [] });
    expect((await app.inject(search + "&limit=0")).statusCode).toBe(400);
    expect((await app.inject("/api/v1/projects/" + other.id + "/assets/" + a.id)).statusCode).toBe(404);
    const summary = path + "/generation/workspace-summary";
    expect((await app.inject(summary)).json().project.name).toBe("A");
    const worker = openStudio({ config: studio.config });
    try {
      worker.db.run("UPDATE projects SET name='renamed' WHERE id=:id", { id: p.id });
      expect((await app.inject(summary)).json().project.name).toBe("renamed");
      expect((await app.inject(search)).json().assets[0].projectName).toBe("renamed");
    } finally { worker.db.close(); }
  } finally { await app.close(); }
}));

import { buildApi } from "@/server/api";
import { commands } from "@/client";
import { VOXEL_FILES } from "@/contracts/voxel";
import { test, expect } from "bun:test";
import { mkdtemp, readFile, copyFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadConfig } from "@/server/config";
import { openStudio } from "@/server/studio";
import { migrate } from "@/server/db/migrate";
import { readZip, encodeZip } from "@/lib/zip";
import { stageStarterData, loadStarterData, STARTER_DIR } from "../../../scripts/starter-data";
import { copyDraft, exportRecipe, importRecipe } from "@/server/starter/recipes";
import { official } from "@/server/starter/official";
import { canonicalDigest } from "@/domain/canonical-json";
import { decode } from "fast-png";
import { createProject } from "@/server/catalog/projects";

async function workspace() {
  const root = await mkdtemp(path.join(tmpdir(), "pf-starter-"));
  const config = loadConfig({ PIXELFORGE_DATA_DIR: root, PIXELFORGE_LOG_DIR: path.join(root, "logs") });
  return openStudio({ config, skipMigrationCheck: true });
}
test("official pair rejects corruption or insufficient space, interrupted boot rolls back, empty and existing workspaces are preserved", async () => {
  const ctx = await workspace(),
    { db, config, clock } = ctx;
  try {
    for (const name of ["initialize.sql", "media.zip", "scene.json", "godot.zip", "manifest.json"])
      await copyFile(path.join(STARTER_DIR, name), path.join(config.paths.dataDir, name));
    await writeFile(path.join(config.paths.dataDir, "media.zip"), "broken");
    await expect(stageStarterData(config, config.paths.dataDir)).rejects.toThrow();
    await expect(stageStarterData({ ...config, minFreeBytes: Number.MAX_SAFE_INTEGER })).rejects.toThrow();
    const data = await stageStarterData(config);
    expect(() =>
      db.transaction(() => {
        migrate(db);
        loadStarterData(db, data);
        throw Error("power_loss");
      }),
    ).toThrow("power_loss");
    expect(db.get("SELECT 1 FROM sqlite_master WHERE name='projects'")).toBeUndefined();
    db.transaction(() => {
      migrate(db);
      loadStarterData(db, data);
    });
    expect(db.all("pragma foreign_key_check")).toEqual([]);
    expect(data.m.counts).toMatchObject({ projects: 8, assets: 979, cards: 911, animated: 510 });
    expect(db.all("SELECT id FROM projects")).toHaveLength(8);
    expect(db.all("SELECT id FROM assets WHERE approved_revision_id IS NOT NULL")).toHaveLength(979);
    expect(db.all("SELECT * FROM jobs")).toHaveLength(0);
    expect(db.all("SELECT * FROM runtime_preferences")).toHaveLength(0);
    const id = createProject(db, clock, { name: "keep-me" }).id;
    migrate(db);
    expect(db.get("SELECT 1 FROM projects WHERE id=:id", { id })).toBeDefined();
  } finally {
    db.close();
  }
}, 30000);
test("approved static, timed animation and graph round-trip to independent IDs without model state", async () => {
  const src = await workspace(),
    dest = await workspace();
  try {
    const input = await stageStarterData(src.config);
    src.db.transaction(() => {
      migrate(src.db);
      loadStarterData(src.db, input);
    });
    migrate(dest.db);
    const p = (await official()).m.projectId;
    const id = (name: string) =>
      src.db.get<{ r: string }>("select approved_revision_id r from assets where project_id=:p and name=:name", {
        p,
        name,
      })!.r;
    const r = id("A0346 存档祭坛");
    await expect(exportRecipe(src, "prj_unknown", r)).rejects.toThrow();
    const draft = await copyDraft(src, p, r);
    expect(draft.request).toContain("A0346 存档祭坛");
    expect(src.db.all("select id from jobs")).toHaveLength(0);
    for (const name of ["A0346 存档祭坛", "A0352 传送门旋转", "A0375 连锁闪电 · 完整序列"]) {
      const a = await exportRecipe(src, p, id(name));
      const [first, again] = await Promise.all([importRecipe(dest, a.bytes), importRecipe(dest, a.bytes)]);
      expect(first.projectId).toEqual(again.projectId);
      expect(first.created).not.toBe(again.created);
      expect(first.projectId).not.toBe(p);
      const rows = dest.db.all<{ name: string; id: string }>(
        "select name,approved_revision_id id from assets where project_id=:p",
        { p: first.projectId },
      );
      expect(rows.length).toBe(a.info.manifest.items.length);
      const newId = rows.find((i) => i.name === name)!.id;
      expect(newId).not.toEqual(id(name));
      const b = await exportRecipe(dest, first.projectId, newId);
      const compare = (m: typeof a.info.manifest) =>
        m.items
          .map((i) => [
            i.name,
            i.pixels,
            JSON.stringify(i.frames),
            i.playback,
            i.dependencies
              .map((d) => d.pixels)
              .sort()
              .join(),
          ])
          .sort();
      expect(compare(b.info.manifest)).toEqual(compare(a.info.manifest));
      for (const item of a.info.manifest.items) {
        const preview = decode(readZip(a.bytes).read(item.key + ".png"));
        const original = decode(await src.blobs.read(item.source));
        expect(Buffer.from(preview.data.buffer)).toEqual(Buffer.from(original.data.buffer));
      }
    }
    expect(dest.db.all("select id from projects")).toHaveLength(3);
    expect(dest.db.all("select id from runtime_configurations")).toHaveLength(0);
    const { bytes } = await exportRecipe(src, p, r);
    const zip = readZip(bytes),
      files = zip.paths.map((path) => ({ path, bytes: zip.read(path), compress: false }));
    const mutate = (change: (m: Record<string, unknown>) => void) => {
      const m = JSON.parse(Buffer.from(zip.read("recipe.json")).toString());
      change(m);
      return encodeZip(
        files.map((f) =>
          f.path === "recipe.json"
            ? { ...f, bytes: Buffer.from(JSON.stringify(m)) }
            : f.path === "sha256.txt"
              ? { ...f, bytes: Buffer.from(canonicalDigest(m)) }
              : f,
        ),
      );
    };
    const bad = [
      mutate((m) => (m.version = "future")),
      mutate((m) => (m.projectId = p)),
      mutate((m) => (m.sql = "SELECT 1")),
      ...["../../x", "C:/temp/x", "/root/x", "evil.sql", "game.gd", files[0]!.path].map((path) =>
        encodeZip([...files, { path, bytes: Buffer.from("invalid"), compress: false }]),
      ),
      encodeZip(files.map((f) => (f.path.endsWith(".png") ? { ...f, bytes: Buffer.from("corrupt") } : f))),
      encodeZip([{ path: "bomb", bytes: new Uint8Array(5 * 1024 * 1024), compress: true }]),
      new Uint8Array(720001),
    ];
    const link = Buffer.from(bytes);
    link.writeUInt32LE((0o120777 << 16) >>> 0, link.indexOf(Buffer.from([80, 75, 1, 2])) + 38);
    bad.push(link);
    const changes = dest.db.get("select total_changes() n");
    for (const bytes of bad) await expect(importRecipe(dest, bytes)).rejects.toThrow();
    expect(dest.db.get("select total_changes() n")).toEqual(changes);
    expect(dest.db.all("pragma foreign_key_check")).toEqual([]);
  } finally {
    src.db.close();
    dest.db.close();
  }
}, 30000);

test("the three approved voxel samples expose complete and project-scoped downloads", async () => {
  const studio = await workspace();
  const data = await stageStarterData(studio.config);
  const { db } = studio;
  db.transaction(() => {
    migrate(db);
    loadStarterData(db, data);
  });
  const api = buildApi(studio);
  try {
    const models = db.all<{ project: string; id: string; hash: string }>(
      `SELECT a.project_id project, f.id, f.blob_sha256 hash FROM assets a
       JOIN revision_files f ON f.revision_id=a.approved_revision_id
       WHERE f.file_key='glb-model'`,
    );
    expect(models).toHaveLength(3);
    expect(new Set(models.map(m => m.hash)).size).toBe(3);
    for (const model of models) {
      const path = commands["asset.download"].parse({ fileId: model.id, format: "voxel-zip" }).path;
      const url = (id: string) => "/api/v1/projects/" + id + path;
      const response = await api.inject(url(model.project));
      expect(response.statusCode).toBe(200);
      const files = readZip(response.rawPayload);
      expect([...files.paths].sort()).toEqual(["manifest.json", "slices.png", ...Object.values(VOXEL_FILES).map(f => f.name)].sort());
      expect(new Bun.CryptoHasher("sha256").update(files.read(VOXEL_FILES.glb.name)).digest("hex")).toBe(model.hash);
      const originals=db.all<{key:string;hash:string;id:string}>(`SELECT file_key AS key,blob_sha256 AS hash,id FROM revision_files
        WHERE revision_id=(SELECT revision_id FROM revision_files WHERE id=:file)`,{file:model.id});
      for(const format of ["vox","glb"] as const){
        const f=originals.find(row=>row.key===VOXEL_FILES[format].key)!;
        const endpoint=commands["asset.download"].parse({fileId:f.id,format}).path;
        const download=await api.inject("/api/v1/projects/"+model.project+endpoint);
        expect(download.statusCode).toBe(200);
        expect(new Bun.CryptoHasher("sha256").update(download.rawPayload).digest("hex")).toBe(f.hash);
        expect(new Bun.CryptoHasher("sha256").update(files.read(VOXEL_FILES[format].name)).digest("hex")).toBe(f.hash);
      }
      const atlas=decode(files.read("views.png")),strip=decode(files.read("slices.png"));
      expect(atlas.width).toBe(atlas.height*8);
      for(let column=0;column<8;column++){
        expect(atlas.data.some((v,i)=>i%4===3 && v>0 && Math.floor(i/4)%atlas.width>=column*atlas.height &&
          Math.floor(i/4)%atlas.width<(column+1)*atlas.height)).toBe(true);
      }
      const recipe=JSON.parse(new TextDecoder().decode(files.read("recipe.json")));
      const slices=Buffer.from(recipe.slices,"base64");
      expect(strip.width).toBe(32);
      expect(strip.height*32).toBe(slices.length);
      for(const start of [0,slices.length-1024]){
        const actual=Buffer.from(strip.data.slice(start*4,(start+1024)*4));
        const expected=Buffer.concat([...slices.subarray(start,start+1024)].map(i=>
          i?Buffer.from(recipe.palette[i-1].slice(1)+"ff","hex"):Buffer.alloc(4)));
        expect(actual.equals(expected)).toBe(true);
      }
      expect((await api.inject(url(data.m.projectId))).statusCode).toBe(404);
    }
  } finally {
    await api.close();
    db.close();
  }
}, 30000);

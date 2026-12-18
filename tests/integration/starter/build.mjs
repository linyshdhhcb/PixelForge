// Offline build only. Source directories are isolated, never the active user's data.
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { Database } from "bun:sqlite";
import { decode } from "fast-png";
import { Db } from "@/server/db/connection";
import { migrate } from "@/server/db/migrate";
import { readZip, writeZip } from "@/lib/zip";
import { canonicalDigest } from "@/domain/canonical-json";
import { sceneSnapshot } from "@/server/project-workspace/scene/snapshot";
import { loadConfig } from "@/server/config";
import { openStudio } from "@/server/studio";
import { defaultStyle } from "@/domain/style-presets";
import { countLibraryAssets } from "@/server/catalog/library-membership";

const qa = path.resolve("artifacts/qa/asset-quality"),
  root = path.join(qa, "11"),
  dir = fs.mkdtempSync(path.join(root, "candidate-"));
const p = "prj_34fe8773df2642b9bbae89c01268beaa",
  set = "set_11a970ad8eee414ea32f58147ac94399";
const sha = (b) => new Bun.CryptoHasher("sha256").update(b).digest("hex");
function checked(name, digest) {
  const buf = fs.readFileSync(path.join(qa, name));
  assert.equal(sha(buf), digest, name);
  return buf;
}
const previous = checked(
  "11/legacy/initialize.sql",
  "0ebd11d6f2cddff600d11a553393eec67f55271f0b8737a23d1aa28fb51d53d8",
);
const media = readZip(
  checked("11/legacy/media.zip", "af4a3ed5a8f96cda211f247a887b8d911b6337235c46ac77b3fc13b570abbbd1"),
);
const godot = checked("10/final1/autumn.zip", "279a7174fb22e567154295223d04034e7d4ac603d9f9fcf6aa156b0d6a052fe7");
const db = new Db(":memory:");
migrate(db);
db.transaction(() => {
  db.exec("PRAGMA defer_foreign_keys=ON");
  db.exec(previous.toString());
});
const cfg = loadConfig({ PIXELFORGE_DATA_DIR: fs.mkdtempSync(path.join(root, "capture-")) });
const prev = new Database(path.join(qa, "10/local-data/studio.sqlite"), { readonly: true });
prev.query("VACUUM INTO ?").run(cfg.paths.database);
prev.close();
cfg.paths.blobs = path.join(qa, "10/local-data/blobs");
const ctx = openStudio({ config: cfg, skipMigrationCheck: true }),
  src = ctx.db;
const m = JSON.parse(
  src.get("SELECT manifest_json FROM revision_sets WHERE project_id=:p AND id=:set", { p, set }).manifest_json,
);
// Exact ordered revision, payload and file allow-list from the accepted autumn set.
assert.equal(canonicalDigest(m.entries), "58fc7c6b6990985b2e9f2fdd3e20311c4d9bad3ce8b63147bb44c08baa796c64");
const snap = await sceneSnapshot(ctx, p, { setId: set, interaction: m.entries[2].id });
snap.versions = snap.versions.filter((v) => v.id === set);
const cleanSnap = JSON.parse(JSON.stringify(snap, (k, v) => (k === "planId" ? undefined : v)));
const titles = new Map([
  [m.entries[4].id, "秋日灵果树"],
  [m.entries[23].id, "秋日灵果树"],
]);
for (const object of cleanSnap.objects) object.title = titles.get(object.revisionId) ?? object.title;
const { versions, candidate, digest, ...body } = cleanSnap;
cleanSnap.digest = canonicalDigest(body);
const scene = JSON.stringify(cleanSnap);
const tables = [
  "projects",
  "style_revisions",
  "assets",
  "asset_revisions",
  "revision_edges",
  "blobs",
  "revision_files",
];
const records = Object.fromEntries(tables.map((t) => [t, db.all("select * from " + t + " order by rowid")]));
const {
  projects,
  style_revisions: styles,
  assets,
  asset_revisions: revs,
  revision_files: files,
  revision_edges: edges,
  blobs,
} = records;
assert.equal(assets.length, 252);
assert.equal(projects.length, 8);
for (const project of projects) {
  const name = project.name.match(/《([^》]+)》/);
  if (name) project.name = name[1];
}
const project = src.get("select * from projects where id=:p", { p });
projects.push({ ...project, name: "藏潮坊 · 秋日药铺", pixel_engine_preference: "auto" });
styles.push(
  src.get("select * from style_revisions where project_id=:p and id=:id", { p, id: project.active_style_revision_id }),
);
for (const s of styles) {
  const clean = defaultStyle();
  s.payload_json = JSON.stringify(clean);
  s.payload_digest = canonicalDigest(clean);
}
const ids = new Set(m.entries.map((e) => e.id));
for (const e of m.entries) {
  const rev = src.get("select * from asset_revisions where id=:id and project_id=:p and status='approved'", {
    p,
    id: e.id,
  });
  assert.equal(rev.payload_digest, e.payload);
  assert.equal(canonicalDigest(JSON.parse(rev.payload_json)), e.payload);
  const asset = src.get("select * from assets where id=:a and project_id=:p", { a: e.assetId, p });
  assets.push({ ...asset, approved_revision_id: e.id, name: titles.get(e.id) ?? e.name, archived_at: null });
  revs.push({ ...rev, number: 1, predecessor_id: null, style_revision_id: project.active_style_revision_id });
  for (const f of e.files) {
    const file = src.get("select * from revision_files where id=:id and revision_id=:r and project_id=:p", {
      id: f.id,
      r: e.id,
      p,
    });
    assert.equal(file.blob_sha256, f.sha256);
    files.push(file);
    if (!blobs.some((b) => b.sha256 === f.sha256))
      blobs.push(src.get("select * from blobs where sha256=:sha", { sha: f.sha256 }));
  }
  for (const edge of src.all("select * from revision_edges where project_id=:p and from_revision_id=:id", {
    p,
    id: e.id,
  })) {
    if (ids.has(edge.to_revision_id)) edges.push(edge);
    else assert.equal(edge.runtime, 0);
  }
}
const unsafe =
  /(?:\bsk-[\w-]{12,}|\b[A-Za-z]:[\\/]|\/(?:home|Users|root|tmp)\/|https?:\/\/|\b\w+@[\w.-]+\.\w+|\b(?:codex|deepseek|claude|acp)\b|"(?:apiKey|prompt|executionId|baseUrl|accessToken|sessionId|agentId)"\s*:)/i;
function audit(text, name) {
  const match = text.match(unsafe);
  if (match) throw Error("Review blocked field in " + name + " at " + match.index);
}
for (const r of revs) {
  r.job_attempt_id = null;
  r.origin = "import";
  const t = JSON.parse(r.technical_report_json),
    { name, form, profile, size, variant, palette } = t.spec;
  r.technical_report_json = JSON.stringify({
    example: true,
    ...(r.project_id === p && { starterScene: true }),
    bindingOnly: !!t.bindingOnly,
    engineVersion: t.engineVersion,
    spec: { name, form, profile, size, variant, palette },
    origin: "starter/2",
  });
}
const entries = [];
for (const b of blobs) {
  const bytes = media.paths.includes(b.sha256) ? media.read(b.sha256) : await ctx.blobs.read(b.sha256);
  assert.equal(sha(bytes), b.sha256);
  assert.equal(b.bytes, bytes.length);
  if (b.mime === "image/png") {
    const img = decode(bytes);
    assert(img.width * img.height <= 4194304);
    for (let i = 8; i < bytes.length; i += 12 + new DataView(bytes.buffer, bytes.byteOffset + i, 4).getUint32(0)) {
      assert(
        ["IHDR", "IDAT", "IEND", "PLTE", "tRNS", "sRGB", "gAMA", "pHYs"].includes(
          Buffer.from(bytes.subarray(i + 4, i + 8)).toString(),
        ),
        "unreviewed PNG chunk",
      );
    }
  } else {
    assert.equal(b.mime, "application/json");
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    JSON.parse(text);
    audit(text, b.sha256);
  }
  entries.push({ path: b.sha256, bytes, compress: b.mime === "application/json" });
}
const literal = (v) => (typeof v === "string" ? "'" + v.replaceAll("'", "''") + "'" : v === null ? "NULL" : String(v));
const sql =
  tables
    .flatMap((t) =>
      records[t].map(
        (r) =>
          "INSERT INTO " +
          t +
          " (" +
          Object.keys(r).join(",") +
          ") VALUES (" +
          Object.values(r).map(literal).join(",") +
          ");",
      ),
    )
    .join("\n") + "\n";
audit(sql, "sql");
audit(scene, "scene");
const gd = readZip(godot);
for (const file of gd.paths) if (!file.endsWith(".png")) audit(Buffer.from(gd.read(file)).toString(), file);
const verify = new Db(":memory:");
migrate(verify);
verify.transaction(() => {
  verify.exec("pragma defer_foreign_keys=ON");
  verify.exec(sql);
  assert.deepEqual(verify.all("pragma foreign_key_check"), []);
});
const counts = {
  projects: projects.length,
  cards: projects.reduce((a, b) => a + countLibraryAssets(verify, b.id), 0),
  assets: revs.filter((r) => !JSON.parse(r.technical_report_json).bindingOnly).length,
  animated: revs.filter((r) => JSON.parse(r.technical_report_json).spec.form === "clip").length,
  files: entries.length,
  stages: edges.filter((e) => e.role === "stage-source").length,
};
const output = {
  "initialize.sql": Buffer.from(sql),
  "media.zip": writeZip(entries),
  "scene.json": Buffer.from(scene + "\n"),
  "godot.zip": godot,
};
const manifest = {
  version: "starter/2",
  schema: 28,
  license: "MIT",
  projectId: p,
  counts,
  files: Object.fromEntries(
    Object.entries(output).map(([key, bytes]) => [key, { sha256: sha(bytes), size: bytes.length }]),
  ),
  sources: [
    { source: "PixelForge Qinglan Valley • c0952b2", license: "MIT", projects: projects.slice(0, 8).map((o) => o.id) },
    {
      source: "PixelForge Cangchaofang • owner approval 2026-12-18 • autumn",
      license: "MIT",
      projects: [p],
      includes: ["scene.json", "godot.zip"],
    },
  ],
  revisions: revs.map((r) => ({
    project: r.project_id,
    id: r.id,
    files: files.filter((f) => f.revision_id === r.id).map((f) => f.blob_sha256),
  })),
};
const meta = JSON.stringify(manifest, null, 2) + "\n";
audit(meta, "manifest");
for (const [file, data] of Object.entries({ ...output, "manifest.json": meta }))
  fs.writeFileSync(path.join(dir, file), data);
ctx.db.close();
verify.close();
db.close();
console.log(JSON.stringify({ dir, counts, digest: sha(meta) }));

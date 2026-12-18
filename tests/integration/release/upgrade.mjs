import path from "node:path";
import fs from "node:fs";
import assert from "node:assert/strict";
import net from "node:net";
import { execFileSync } from "node:child_process";
import sharp from "sharp";
import { probe, checkPort } from "../../../scripts/local/services.mjs";
import { loadConfig } from "@/server/config";
import { Db } from "@/server/db/connection";
import { migrationStatus } from "@/server/db/migrate";
import { hash } from "@/server/starter/official";
import { BlobStore } from "@/server/storage/blob-store";
import { encodeZip, readZip } from "@/lib/zip";
import { buildPortablePackage } from "@/server/export/package";

const qa = path.resolve("artifacts/qa/asset-quality"),
  base = "c0952b25b3394e012b1e75fddc84e39a512b216e";
fs.mkdirSync(path.join(qa, "12"), { recursive: true });
const dir = fs.mkdtempSync(path.join(qa, "12/restore-"));
const active = path.join(dir, "running"),
  backup = path.join(dir, "backup"),
  restored = path.join(dir, "restored");
const archive = path.join(dir, "previous.tar");
execFileSync("git", ["archive", "--format=tar", "--output=" + archive, base], { windowsHide: true });
const env = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !k.startsWith("PIXELFORGE_") && !k.startsWith("OPENAI_")),
);
function install(root) {
  const code = path.join(root, "node_modules/previous");
  fs.mkdirSync(code, { recursive: true });
  execFileSync("tar", ["-xf", archive, "-C", code], { windowsHide: true });
  return code;
}
function start(code, root) {
  const data = path.join(root, "data");
  execFileSync(process.execPath, ["scripts/migrate.ts"], {
    cwd: code,
    windowsHide: true,
    env: {
      ...env,
      PIXELFORGE_STARTER_DATA: "1",
      PIXELFORGE_DATA_DIR: data,
      PIXELFORGE_LOG_DIR: path.join(dir, "logs"),
    },
  });
  return loadConfig({ PIXELFORGE_DATA_DIR: data }).paths;
}
const old = start(install(active), active);
const store = (p) => new BlobStore(p.blobs, path.join(p.staging, "tmp"));
const report = { base, archive: hash(fs.readFileSync(archive)), case: path.basename(dir) };
function audit(p, v) {
  const db = new Db(p.database);
  try {
    assert.equal(migrationStatus(db).current, v);
    assert.equal(db.all("pragma foreign_key_check").length, 0);
    assert.equal(db.get("pragma integrity_check").integrity_check, "ok");
    const items = db.all(
      "select id,approved_revision_id from assets where approved_revision_id is not null order by id",
    );
    const rows = db.all("select distinct blob_sha256 sha from revision_files order by sha");
    assert(items.length >= 252 && rows.length > 0);
    for (const { sha } of rows) assert.equal(hash(fs.readFileSync(store(p).pathFor(sha))), sha);
    return { approved: items.length, media: rows.length, digest: hash(JSON.stringify([items, rows])) };
  } finally {
    db.close();
  }
}
report.before = audit(old, 26);
const db = new Db(old.database);
const item = db.get(
  "select project_id p,approved_revision_id r from assets where approved_revision_id is not null limit 1",
);
const pack = await buildPortablePackage(db, store(old), item.p, [item.r]);
db.close();
const out = path.join(old.dataDir, "rollback-exports");
fs.mkdirSync(out);
fs.writeFileSync(path.join(out, "portable.zip"), encodeZip(pack.files));
for (const ext of ["aseprite", "gif"])
  fs.copyFileSync(path.join(qa, "01/base-v1/A1-aseprite/main." + ext), path.join(out, "main." + ext));
const proofs = (folder) =>
  Object.fromEntries(fs.readdirSync(folder).map((k) => [k, hash(fs.readFileSync(path.join(folder, k)))]));
report.exports = proofs(out);
fs.cpSync(old.dataDir, backup, { recursive: true });
const updated = start(process.cwd(), active);
report.after = audit(updated, 28);
assert.deepEqual(report.before, report.after);
// Fault injection confined to this disposable copy, after the database has been closed.
assert(updated.database.startsWith(active + path.sep));
fs.writeFileSync(path.join(out, "portable.zip"), "incomplete update");
assert.notDeepEqual(proofs(out), report.exports);
fs.cpSync(backup, path.join(restored, "data"), { recursive: true });
assert.equal(hash(fs.readFileSync(archive)), report.archive);
const previous = start(install(restored), restored);
report.restored = audit(previous, 26);
assert.deepEqual(report.before, report.restored);
const files = path.join(previous.dataDir, "rollback-exports");
assert.deepEqual(proofs(files), report.exports);
const zip = readZip(fs.readFileSync(path.join(files, "portable.zip")));
for (const file of pack.files) assert.equal(hash(zip.read(file.path)), hash(file.bytes));
report.portableFiles = zip.paths.length;
const src = fs.readFileSync(path.join(files, "main.aseprite"));
assert.equal(src.readUInt16LE(4), 0xa5e0);
assert.equal(src.readUInt32LE(0), src.length);
const gif = sharp(path.join(files, "main.gif"), { animated: true });
report.gifFrames = (await gif.metadata()).pages;
assert(report.gifFrames > 1);
await gif.raw().toBuffer();
report.sourceFrames = src.readUInt16LE(6);
process.env.PIXELFORGE_BUN = path.join(dir, "missing-bun");
assert.throws(() => probe({ directory: process.cwd(), windows: process.platform === "win32" }), /需要 Bun/);
const socket = net.createServer();
await new Promise((resolve) => socket.listen(0, "127.0.0.1", resolve));
try {
  await assert.rejects(checkPort(socket.address().port, "QA"), /无法监听/);
} finally {
  socket.close();
}
report.guards = ["missing-bun", "port-in-use"];
fs.writeFileSync(path.join(qa, "12/upgrade.json"), JSON.stringify(report, null, 2));
console.log(report);

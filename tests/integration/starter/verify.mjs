import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Database } from "bun:sqlite";
import sharp from "sharp";
import { runMigrations } from "../../../scripts/migrate";
import { loadConfig } from "@/server/config";
import { openStudio } from "@/server/studio";
import { canonicalDigest } from "@/domain/canonical-json";
import { importRecipe, exportRecipe } from "@/server/starter/recipes";
import { hash, official } from "@/server/starter/official";
import { verify } from "@/server/starter/codec";
const qa = path.resolve("artifacts/qa/asset-quality"),
  root = path.join(qa, "11");
const evidence = {};
const output = fs.mkdtempSync(path.join(root, "compat-"));
for (const k of Object.keys(process.env)) if (/^(OPENAI_|PIXELFORGE_)/.test(k)) delete process.env[k];
process.env.PIXELFORGE_LOG_DIR = path.join(output, "logs");
process.env.PIXELFORGE_DATA_DIR = output;
process.env.PIXELFORGE_STARTER_DATA = "0";
await runMigrations();
let s = openStudio();
assert.equal(s.db.all("select * from projects").length, 0);
s.db.close();
process.env.PIXELFORGE_STARTER_DATA = "1";
await runMigrations();
s = openStudio();
assert.equal(s.db.all("select * from projects").length, 0);
evidence.empty = 0;
const pack = fs.readFileSync(path.join(root, "desktop-recipe.zip"));
const { manifest } = verify(pack),
  frames = manifest.items.at(-1).frames;
assert.deepEqual(verify(fs.readFileSync(path.join(root, "mobile-recipe.zip"))).manifest, manifest);
for (const tag of ["desktop", "mobile"]) {
  const gif = fs.readFileSync(path.join(root, tag + "-chime.gif"));
  const decoder = sharp(gif, { animated: true });
  const { pages, delay, loop, width, pageHeight } = await decoder.metadata();
  const pixels = await decoder.ensureAlpha().raw().toBuffer();
  assert.equal(pages, frames.length);
  assert.equal(loop, 0);
  assert.equal(width, frames[0].rect[2]);
  assert.equal(pageHeight, frames[0].rect[3]);
  const { data, info } = await sharp(verify(pack).items.at(-1).png)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const original = [];
  let bad = 0;
  frames.forEach(({ rect: [x, y, w, h], durationMs }, i) => {
    assert(Math.abs(delay[i] - durationMs) <= 10);
    for (let j = 0; j < h; j++)
      for (let k = 0; k < w; k++) {
        const a = ((y + j) * info.width + x + k) * 4,
          b = ((i * h + j) * w + k) * 4;
        if (data[a + 3] !== pixels[b + 3] || (data[a + 3] && data.readUInt32LE(a) !== pixels.readUInt32LE(b))) bad++;
      }
    original.push(durationMs);
  });
  assert.equal(bad, 0);
  evidence[tag] = {
    pages,
    width,
    pageHeight,
    loop,
    bad,
    sourceMs: original.reduce((a, b) => a + b),
    gifMs: delay.reduce((a, b) => a + b),
    sha: hash(gif),
    source: manifest.items.at(-1).source,
  };
}
const added = await importRecipe(s, pack);
assert(added.created);
process.env.PIXELFORGE_RECIPE_IMPORT = "0";
await assert.rejects(importRecipe(s, pack));
const r = s.db.get("select approved_revision_id id from assets where project_id=:p", { p: added.projectId });
assert.equal((await exportRecipe(s, added.projectId, r.id)).info.manifest.items[0].pixels, manifest.items[0].pixels);
assert.equal(s.db.all("pragma foreign_key_check").length, 0);
s.db.close();
evidence.gate = "disabled_import_read_ok";
const prev = new Database(path.join(qa, "10/local-data/studio.sqlite"), { readonly: true });
function signature(d) {
  const tables = [
    "projects",
    "runtime_configurations",
    "runtime_preferences",
    "asset_revisions",
    "revision_files",
    "revision_edges",
    "asset_plans",
    "jobs",
    "revision_sets",
  ];
  return canonicalDigest(tables.map((t) => d.query("select * from " + t + " order by rowid").all()));
}
const before = signature(prev);
process.env.PIXELFORGE_DATA_DIR = path.join(output, "existing");
const cfg = loadConfig();
fs.mkdirSync(cfg.paths.dataDir, { recursive: true });
prev.query("VACUUM INTO ?").run(cfg.paths.database);
prev.close();
const result = await runMigrations();
assert.equal(result.seeded, null);
const current = new Database(cfg.paths.database, { readonly: true });
assert.equal(signature(current), before);
assert.equal(current.query("pragma foreign_key_check").all().length, 0);
evidence.existing = { digest: before, applied: result.applied };
current.close();
process.env.PIXELFORGE_DATA_DIR = path.join(output, "all");
await runMigrations();
s = openStudio();
const release = await official();
let tested = 0;
for (const item of release.m.revisions) {
  await exportRecipe(s, item.project, item.id);
  tested++;
}
evidence.roundtrips = tested;
s.db.close();
fs.writeFileSync(path.join(root, "compat.json"), JSON.stringify(evidence, null, 2));
console.log(JSON.stringify(evidence));

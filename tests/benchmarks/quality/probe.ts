import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";
import sharp from "sharp";
import { Db } from "@/server/db/connection";
import { migrate } from "@/server/db/migrate";
import { readZip } from "@/lib/zip";
import { reviewPixelDraft } from "@/server/generation/engines/pixelbolt/pixel-art-review";
import { reviewAtlas } from "@/server/generation/engines/voxel/section-agent";
import { bakeSections, inspectViews } from "@/server/generation/engines/voxel/bake";

export function digest(data: Uint8Array | string) {
  return createHash("sha256").update(data).digest("hex");
}

// Reset the stream per image, and never move transparent pixels or empty voxels.
export function shuffle(input: Uint8Array, stride: 1 | 4) {
  if (input.length % stride) throw Error("Incomplete pixel");
  const out = Buffer.from(input);
  const ids: number[] = [];
  for (let i = 0; i < out.length; i += stride) {
    if (stride === 4 ? out[i+3] === 255 : out[i] !== 0) ids.push(i);
  }
  let seed = 42;
  for (let i = ids.length - 1; i > 0; i--) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    const x = ids[i]!, y = ids[seed % (i+1)]!;
    for (let k = 0; k < stride; k++) {
      [out[x+k], out[y+k]] = [out[y+k]!, out[x+k]!];
    }
  }
  const changed = ids.filter(i => !out.subarray(i, i+stride).equals(input.subarray(i, i+stride))).length;
  return { out, changed, total: ids.length };
}

function starterFiles() {
  const db = new Db(":memory:");
  try {
    migrate(db);
    db.transaction(() => {
      db.exec("pragma defer_foreign_keys=ON");
      db.exec(readFileSync("starter/initialize.sql", "utf8"));
      assert.equal(db.all("pragma foreign_key_check").length, 0);
    });
    return db.all<{ hash: string }>(`
      SELECT DISTINCT f.blob_sha256 AS hash FROM assets a
      JOIN asset_revisions r ON r.id=a.approved_revision_id
      JOIN revision_files f ON f.revision_id=r.id JOIN blobs b ON b.sha256=f.blob_sha256
      WHERE f.role='normalized' AND b.mime='image/png'
        AND json_extract(r.technical_report_json,'$.spec.form')='still'
        AND coalesce(json_extract(r.technical_report_json,'$.spec.production'),'')!='voxel-static'
      ORDER BY hash`);
  } finally {
    db.close();
  }
}

const limits = { maxEntries: 4096, maxEntryBytes: 4194304, maxTotalBytes: 67108864 };

export async function probe() {
  const zip = readZip(readFileSync("starter/media.zip"), limits);
  const files = starterFiles();
  const stats = { files: files.length, tested: 0, equal: 0, changed: 0, total: 0, feedbackChanged: 0 };
  const evidence = createHash("sha256");
  for (const { hash } of files) {
    const bytes = zip.read(hash);
    assert.equal(digest(bytes), hash);
    const { data, info } = await sharp(bytes, { limitInputPixels: 1024 ** 2 })
      .ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    if (info.width !== info.height || info.channels !== 4) continue;
    const { out, changed, total } = shuffle(data, 4);
    if (!changed) continue;
    const before = reviewPixelDraft(data, info.width);
    const after = reviewPixelDraft(out, info.width);
    evidence.update(JSON.stringify([hash, digest(out), before, after]));
    stats.tested++;
    stats.changed += changed;
    stats.total += total;
    if (before.score === after.score) stats.equal++;
    if (before.feedback !== after.feedback) stats.feedbackChanged++;
  }
  const voxels = [];
  for (const name of ["roadster", "fighter", "cottage"]) {
    const pack = readZip(readFileSync("docs/media/voxel/" + name + ".zip"), limits);
    const recipe = JSON.parse(Buffer.from(pack.read("recipe.json")).toString());
    const original = Buffer.from(recipe.slices, "base64");
    for (const mode of ["original", "swap", "shuffle"]) {
      const data = mode === "shuffle" ? shuffle(original, 1).out : Buffer.from(original);
      if (mode === "swap") {
        for (const [i, value] of data.entries()) {
          if (value >= 2 && value <= 10) data[i] = 2 + (value - 2 + 3) % 9;
        }
      }
      const slices = data.toString("base64");
      const views = await bakeSections({ ...recipe, slices }, 128);
      if (mode === "original") assert.ok(Buffer.from(views.atlas).equals(pack.read("views.png")), name);
      const { score } = await reviewAtlas(views.atlas, recipe.palette, slices);
      await inspectViews(views, recipe.palette, 128);
      voxels.push({ name, mode, score, changed: data.filter((v,i) => original[i] !== v).length,
        atlas: digest(views.atlas) });
    }
  }
  return { stats, evidence: evidence.digest("hex"), voxels };
}

if (import.meta.main) console.log(JSON.stringify(await probe(), null, 2));

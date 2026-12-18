import path from "node:path";
import fs from "node:fs";
import { Database } from "bun:sqlite";
import assert from "node:assert/strict";
import { canonicalDigest } from "@/domain/canonical-json";
const name = process.argv[2];
assert(/^clean-[a-z0-9]+$/.test(name));
const root = path.resolve("artifacts/qa/asset-quality/11", name, "local-data");
const db = new Database(path.join(root, "studio.sqlite"), { readonly: true });
const q = (s) => db.query(s).all(),
  n = (s) => Object.values(q("SELECT COUNT(*) FROM " + s)[0])[0];
const catalog = await (await fetch("http://127.0.0.1:34381/api/v1/projects")).json();
const stats = {
  projects: n("projects"),
  cards: catalog.projects.reduce((sum, p) => sum + p.assetCount, 0),
  products: n("asset_revisions WHERE coalesce(json_extract(technical_report_json,'$.bindingOnly'),0)=0"),
  stages: n("revision_edges WHERE role='stage-source'"),
  files: n("blobs"),
  jobs: n("jobs"),
  plans: n("asset_plans"),
  models: n("runtime_configurations"),
  drafts: n("recipe_drafts"),
  references: q("pragma foreign_key_check").length,
  hash: canonicalDigest(q("SELECT id,payload_digest,technical_report_json FROM asset_revisions ORDER BY id")),
};
for (const f of q("select sha256 from blobs")) {
  const file = path.join(root, "blobs/sha256", f.sha256.slice(0, 2), f.sha256);
  assert.equal(new Bun.CryptoHasher("sha256").update(fs.readFileSync(file)).digest("hex"), f.sha256);
}
assert.equal(stats.jobs + stats.plans + stats.models + stats.references + stats.drafts, 0);
console.log(JSON.stringify(stats));
db.close();

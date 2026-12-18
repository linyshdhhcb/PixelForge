import { Database } from "bun:sqlite";
import type { PlanIR, SlotOutput } from "@/contracts/asset-plan";
import { lockedEngine } from "@/server/generation/engines/registry";
import { motionDir, motionUnits } from "./audit";
import { ensure, load, units, save, root, sha } from "../quality-bench/base";
import { replay } from "../quality-bench/report";
import path from "node:path";
import { readFileSync } from "node:fs";
import sharp from "sharp";
const label = process.argv[2]!,
  dir = motionDir(label),
  out = path.resolve(root, "../03");
const raw = (b: Uint8Array) => sharp(b).ensureAlpha().raw().toBuffer();
const db = new Database(path.join(dir, "local-data/studio.sqlite"), { readonly: true });
try {
  const rows = replay(
    dir,
    label === "base-v1" ? units.filter((u) => u.item.id === "S1" || u.item.playback !== "still") : motionUnits,
  );
  const proof = [];
  for (const { u, result: r } of rows) {
    ensure(r?.technical, "missing_media");
    const folder = path.join(dir, u.key),
      { plan } = load<{ plan: PlanIR }>(path.join(folder, "spec.json"));
    const inputs = new Map<string, SlotOutput & { slotId: string; stage: string }>();
    for (const m of r.revisions) {
      const ret = db
        .query("SELECT technical_report_json AS report FROM asset_revisions WHERE id=? AND project_id=?")
        .get(m.revisionId, r.projectId) as { report: string };
      const { recipe, engineVersion, slotDigest } = JSON.parse(ret.report);
      const slot = plan.slots.find((s) => s.digest === slotDigest);
      ensure(slot?.engine && slot.engine.version === engineVersion, "snapshot");
      const engine = lockedEngine(slot.engine, slot.spec)!;
      const graphic = await engine.generate(recipe, slot.spec, {
        workDir: out,
        signal: AbortSignal.timeout(90000),
        dependencies: slot.dependencies.map((id) => inputs.get(id)!),
        readDependency: async (id, ext) => readFileSync(path.join(folder, inputs.get(id)!.stage + "." + ext)),
      });
      const pixels = await raw(graphic.png);
      ensure(pixels.equals(await raw(readFileSync(path.join(folder, m.png)))), "pixel_regression_" + u.key);
      if (graphic.preview?.kind === "animation") {
        ensure(
          graphic.preview.playback === m.playback &&
            graphic.preview.frames.length === m.frames.length &&
            graphic.preview.frames.every(
              (f, i) => f.rect.join() === m.frames[i]!.rect.join() && f.durationMs === m.frames[i]!.durationMs,
            ),
          "playback_regression",
        );
      }
      const png = m.files[m.png]!;
      inputs.set(slot.id, {
        slotId: slot.id,
        stage: m.stage,
        assetId: m.assetId,
        fileId: m.fileId,
        revisionId: m.revisionId,
        sha256: png.sha256,
        bytes: png.bytes,
        height: graphic.height,
        width: graphic.width,
        title: u.key,
        metadataSha256: m.files[m.stage + ".json"]?.sha256,
      });
      proof.push({ key: u.key, stage: m.stage, version: engineVersion, rgba: sha(pixels) });
    }
  }
  save(path.join(out, label + "-replay.json"), proof);
  console.log(proof.length, sha(JSON.stringify(proof)));
} finally {
  db.close();
}

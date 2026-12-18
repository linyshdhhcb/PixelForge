import path from "node:path";
import { readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { Database } from "bun:sqlite";
import sharp from "sharp";
import { withAseprite } from "@/server/generation/engines/aseprite/runtime";
import { original } from "../quality-review/fixed";
import { ensure, sha } from "../quality-bench/base";
import { gifDelays } from "../quality-bench/media";
import { canonicalDigest } from "@/domain/canonical-json";
import { checkEdit, drawEdited } from "@/server/project-workspace/revision-render";
import { initialState, applyCommand } from "@/server/project-workspace/revision-art";
import { frames } from "@/server/generation/engines/review/patch";
import type { Draft } from "@/server/generation/engines/review/evidence";

const root = path.resolve("artifacts/qa/asset-quality/05");
const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const signal = AbortSignal.timeout(150000);
const span = (d: Draft) => {
  if (!("performance" in d)) return 0;
  const angles = d.drawing.motion!.poses.map((p) => p.changes.find((c) => c.part === d.performance.driver)?.angle ?? 0);
  return Math.max(...angles) - Math.min(...angles);
};
async function reopen(dir: string, file: string, holds: number[], rgba: Buffer[], layer: string) {
  await withAseprite(dir, signal, async (session, tmp) => {
    const a = path.join(tmp, "copy.aseprite"),
      b = path.join(tmp, "layer.aseprite"),
      png = path.join(tmp, "frame.png");
    copyFileSync(file, a);
    const info = async () =>
      session.call<{ layers: { name: string }[]; frames: { durationMs: number }[]; tags: unknown[] }>("sprite.info", {
        includePalette: false,
      });
    const get = async (i: number) => {
      await session.call("export.run", { op: "png", path: png, frame: i + 1, scale: 1 });
      return sharp(readFileSync(png)).ensureAlpha().raw().toBuffer();
    };
    await session.call("sprite.manage", { op: "open", path: a });
    const initial = await info();
    ensure(
      initial.layers.some((l) => l.name === layer) &&
        canonicalDigest(initial.frames.map((f) => f.durationMs)) === canonicalDigest(holds) &&
        initial.tags.length > 0,
      "source_timing",
    );
    for (const [i, f] of rgba.entries()) ensure(f.equals(await get(i)), "source_pixels");
    await session.call("draw.batch", {
      layer,
      frame: 1,
      paletteLock: false,
      ops: [{ kind: "pixels", color: "#55f0ab", points: [{ x: 1, y: 1 }] }],
    });
    await session.call("sprite.manage", { op: "save_as", path: b });
    await session.call("sprite.manage", { op: "close" });
    await session.call("sprite.manage", { op: "open", path: b });
    const saved = await info();
    ensure(
      canonicalDigest(initial.layers.map((l) => l.name)) === canonicalDigest(saved.layers.map((l) => l.name)) &&
        canonicalDigest(initial.tags) === canonicalDigest(saved.tags),
      "layer_or_tag",
    );
    for (const [i, f] of rgba.entries()) {
      const expected = Buffer.from(f);
      if (i === 0) expected.writeUInt32BE(0x55f0abff, 4 * 65);
      ensure(expected.equals(await get(i)), "unrelated_native_change");
    }
    copyFileSync(b, path.join(dir, "headless-edit.aseprite"));
    console.log("native re-opened and saved one-layer change", layer, holds.length, sha(readFileSync(b)));
  });
}
for (const item of ["A1", "S2"]) {
  const db = new Database(path.join(root, item, "local-data/studio.sqlite"), { readonly: true });
  for (const route of ["pixelbolt", "aseprite"]) {
    const key = item + "-" + route,
      dir = path.join(root, item, route),
      src = read(path.join(dir, "source.json"));
    const { draft: base, spec, revision } = original(key);
    let parent = revision,
      art = base,
      state = initialState(art, spec),
      before = await drawEdited(art, state, spec, dir, signal);
    const rows = [];
    let color = "";
    for (const version of item === "A1" ? [2, 3, 4] : [2]) {
      const file = path.join(dir, "v" + version),
        history = read(path.join(dir, "history-" + version + ".json"));
      const v = history.revisions.find((r: { number: number }) => r.number === version);
      ensure(v.parentId === parent && v.baseId === revision && history.activeId === revision, "lineage");
      const result = db
        .query("SELECT technical_report_json report FROM asset_revisions WHERE id=? AND asset_id=? AND project_id=?")
        .get(v.id, src.assetId, src.projectId) as { report: string };
      const proof = JSON.parse(result.report).workspaceEdit;
      const hashes: Record<string, string> = {};
      for (const entry of v.files) {
        const ext = entry.fileKey === "prop" ? "png" : entry.fileKey === "metadata" ? "json" : "aseprite";
        hashes[ext] = sha(readFileSync(file + "." + ext));
        ensure(hashes[ext] === entry.sha256, "hash_" + ext);
      }
      const patch = applyCommand(art, state, spec, proof.command, before.layers, proof.lockedParts, null);
      const meta = read(file + ".json");
      ensure(canonicalDigest(patch.draft) === canonicalDigest(meta.revision.recipe), "recipe_mismatch");
      const next = await drawEdited(patch.draft, patch.state, spec, dir, signal);
      const verified = await checkEdit(before, next, patch.targets, spec, proof.command, patch.draft);
      ensure(
        canonicalDigest(verified) === canonicalDigest(proof.protection) && hashes.png === sha(next.graphic.png),
        "different_replay",
      );
      const range = span(patch.draft);
      if ("performance" in patch.draft) {
        const c = patch.draft.drawing.materials.find((m) => m.name === "glass")!.base.toLowerCase();
        if (version === 2) color = c;
        ensure(
          c === color &&
            parseInt(c.slice(3, 5), 16) > 128 &&
            parseInt(c.slice(5), 16) > 165 &&
            parseInt(c.slice(1, 3), 16) < 52,
          "not_cyan",
        );
        if (version >= 3) ensure(range > span(base), "amplitude");
        const sequence = await frames(next.graphic, spec.size);
        const gif = readFileSync(file + ".gif"),
          img = sharp(gif, { animated: true }),
          header = await img.metadata();
        hashes.gif = sha(gif);
        const holds = sequence.map((f) => f.end - f.start);
        ensure(
          header.loop === 0 &&
            header.pages === holds.length &&
            canonicalDigest(header.delay) === canonicalDigest(gifDelays(holds)),
          "gif_timing",
        );
        const actual = await img.ensureAlpha().raw().toBuffer();
        for (const [i, { rgba }] of sequence.entries()) {
          const offset = i * rgba.length;
          for (let k = 0; k < rgba.length; k += 4) {
            ensure(actual[offset + k + 3] === rgba[k + 3], "gif_alpha");
            if (rgba[k + 3]) ensure(actual.readUInt32BE(offset + k) === rgba.readUInt32BE(k), "gif_pixel");
          }
        }
        if (version === 4) {
          const cross = patch.draft.performance.events.find((e) => e.kind === "cross")!;
          ensure(verified.peakMs! > patch.draft.drawing.motion!.poses[cross.key]!.atMs, "peak");
          if (route === "aseprite")
            await reopen(
              dir,
              file + ".aseprite",
              holds,
              sequence.map((f) => f.rgba),
              patch.draft.performance.driver,
            );
        }
      } else ensure(proof.command.op === "notch" && proof.protection.unchangedLayers.includes("core"), "wood_core");
      rows.push({ id: v.id, parent, version, verified, range, color, hashes, command: proof.command });
      console.log(key, version, range, verified.changed, verified.peakMs ?? "-", hashes.png!.slice(0, 12));
      before = next;
      art = patch.draft;
      state = patch.state;
      parent = v.id;
    }
    writeFileSync(path.join(dir, "verified.json"), JSON.stringify({ originalSpan: span(base), rows }, null, 2));
  }
  db.close();
}

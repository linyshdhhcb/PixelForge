import { StillArtVersion } from "@/contracts/asset-plan";
import { thumbnailCues } from "@/server/generation/engines/still-art/readability";
import { featureMetrics } from "@/server/generation/engines/still-art/detail";
import { Database } from "bun:sqlite";
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { withAseprite } from "@/server/generation/engines/aseprite/runtime";
import { lockedEngine } from "@/server/generation/engines/registry";
import { renderPixelFrames } from "@/server/generation/engines/pixelbolt/pixelbolt";
import type { ArtRecipe } from "@/contracts/pixelbolt-recipe";
import type { PlanIR } from "@/contracts/asset-plan";
import { directory, ensure, load, root, save, sha, units } from "../quality-bench/base";
import { replay } from "../quality-bench/report";

import { pixelArtwork } from "@/server/generation/engines/still-art/inspect";
function colorLayers(layers: Uint8Array[]) {
  const out = Buffer.alloc(layers[0]!.length);
  layers.forEach((layer, i) => {
    const color = Buffer.from(maskColor(i).slice(1) + "ff", "hex");
    for (let j = 0; j < layer.length; j += 4) if (layer[j + 3]) color.copy(out, j);
  });
  return out;
}
const maskColor = (i: number) => "#" + sha("part " + i).slice(0, 6);
async function rgba(png: Uint8Array) {
  return sharp(png).toColourspace("srgb").ensureAlpha().raw().toBuffer();
}
async function layerMap(source: Buffer, original: Buffer, temp: string) {
  return withAseprite(temp, AbortSignal.timeout(30000), async (session, work) => {
    const file = path.join(work, "open.aseprite");
    writeFileSync(file, source);
    await session.call("sprite.manage", { op: "open", path: file });
    const info = await session.call<{ layers: { name: string }[] }>("sprite.info", { includePalette: true });
    const names = info.layers.map((l) => l.name);
    const visibility = async (test: (name: string) => boolean) => {
      await session.call("layer.apply", { batch: names.map((name) => ({ name, op: "set", visible: test(name) })) });
      const output = path.join(work, "layer.png");
      await session.call("export.run", { op: "png", path: output, frame: 1, scale: 1 });
      return rgba(readFileSync(output));
    };
    const planes: Uint8Array[] = [];
    const tinted = Buffer.alloc(original.length);
    for (const [i, name] of names.entries()) {
      const pixels = await visibility((other) => other === name);
      planes.push(pixels);
      const shade = Buffer.from(maskColor(i).slice(1) + "ff", "hex");
      for (let k = 0; k < pixels.length; k += 4) if (pixels[k + 3]) shade.copy(tinted, k);
    }
    ensure(names.length > 1 && new Set(names).size === names.length, "missing_editable_layers");
    let hidden: string | undefined;
    for (const layer of names.slice().reverse()) {
      const mask = await visibility((name) => name !== layer);
      if (!mask.equals(original)) {
        hidden = layer;
        break;
      }
    }
    ensure(hidden, "no_visible_edit");
    const restore = await visibility(() => true);
    ensure(restore.equals(original), "restored_pixels_changed");
    return { tinted, planes, names, hidden, hideChanged: true, restored: sha(restore) };
  });
}
export function candidateDirectory(run: string) {
  ensure(/^[a-z][a-z0-9-]{2,40}$/.test(run) && run !== "base-v1", "invalid_label");
  const parent = path.resolve(root, "../02");
  const dir = path.join(parent, run);
  for (const folder of [parent, dir]) {
    if (!existsSync(folder)) mkdirSync(folder);
    ensure(lstatSync(folder).isDirectory(), "unsafe_directory");
  }
  return dir;
}
export async function diagnostics(run: string) {
  const dir = run === "base-v1" ? directory(run) : candidateDirectory(run);
  const rows = replay(
    dir,
    units.filter((u) => u.item.playback === "still"),
  );
  const parent = path.resolve(root, "../02");
  if (!existsSync(parent)) mkdirSync(parent);
  ensure(lstatSync(parent).isDirectory(), "unsafe_directory");
  const out = path.join(parent, run + "-diagnostics");
  if (!existsSync(out)) mkdirSync(out);
  ensure(lstatSync(out).isDirectory(), "unsafe_directory");
  const db = new Database(path.join(dir, "local-data/studio.sqlite"), { readonly: true });
  const panels: { input: Buffer; left: number; top: number }[] = [];
  const features = [];
  const thumbnails = [];
  const evidence = [];
  try {
    for (const [i, { u, result: r }] of rows.entries()) {
      ensure(r?.technical, "missing_source");
      const data = load<{ plan: PlanIR }>(path.join(dir, u.key, "spec.json"));
      const slot = data.plan.slots.find((s) => s.id === r.slots[0]!.id)!;
      const ret = db
        .query("SELECT technical_report_json AS report FROM asset_revisions WHERE id=? AND project_id=?")
        .get(r.revisions[0]!.revisionId, r.projectId) as { report: string };
      const { recipe, engineVersion, slotDigest } = JSON.parse(ret.report);
      ensure(slot.engine && slot.digest === slotDigest && slot.engine.version === engineVersion, "source_version");
      const engine = lockedEngine(slot.engine, slot.spec)!;
      const image = await engine.generate(recipe, slot.spec, {
        dependencies: [],
        signal: AbortSignal.timeout(30000),
        workDir: out,
        readDependency: async () => {
          throw new Error("unexpected_dependency");
        },
      });
      const original = await rgba(image.png);
      const media = r.revisions[0]!;
      ensure(original.equals(await rgba(readFileSync(path.join(dir, u.key, media.png)))), "replay_diff");
      const size = u.item.size;
      const source = Object.keys(media.files).find((n) => n.endsWith(".aseprite"));
      ensure(Boolean(source) === (u.route === "aseprite"), "source_route_mismatch");
      const native = source ? await layerMap(readFileSync(path.join(dir, u.key, source)), original, out) : null;
      const ops = recipe.drawing.ops as ArtRecipe["ops"] | undefined;
      const mapped =
        StillArtVersion.safeParse(recipe.type).success && recipe.engine === "pixelbolt"
          ? pixelArtwork(recipe, slot.spec).planes
          : undefined;
      const parts =
        native?.tinted ??
        (mapped
          ? colorLayers(mapped)
          : renderPixelFrames(size, [{ name: "mask", ops: ops!.map((op, j) => ({ ...op, color: maskColor(j) })) }], {
              policy: "guided",
              colors: [],
            })[0]!);
      const silhouette = Buffer.from(original),
        values = Buffer.from(original);
      for (let x = 0; x < original.length; x += 4) {
        if (!original[x + 3]) continue;
        silhouette.fill(238, x, x + 3);
        const luma = 0.2126 * original[x]! + 0.7152 * original[x + 1]! + 0.0722 * original[x + 2]!;
        values.fill(25 + Math.floor(luma / 64) * 70, x, x + 3);
      }
      const names =
        native?.names ??
        recipe.drawing.parts?.map((p: { name: string }) => p.name) ??
        ops!.map((_, j) => "stroke-" + j);
      if (recipe.composition) {
        const at = names.indexOf(recipe.composition.feature);
        ensure(at >= 0, "missing_feature");
        const feature = featureMetrics(native?.planes ?? mapped!, names, at, size);
        const recorded = image.metadata?.composition as { parts: { id: string; visible: number; painted: number }[] };
        const entry = recorded.parts.find((p) => p.id === feature.part);
        ensure(entry?.visible === feature.shown && entry?.painted === feature.painted, "mask_counts_changed");
        features.push({ key: u.key, ...feature });
      }
      const planes = native?.planes ?? mapped;
      if (planes && recipe.composition) {
        const owner = new Int8Array(size * size).fill(-1);
        planes.forEach((layer: Uint8Array, i: number) => {
          for (let k = 0; k < size * size; k++) if (layer[k * 4 + 3]) owner[k] = i;
        });
        const cues = thumbnailCues(
          original,
          size,
          owner,
          names,
          recipe.detail?.relation === "coating" ? recipe.composition.feature : undefined,
        );
        thumbnails.push({ key: u.key, ...cues });
        if (recipe.type === "still-art/5")
          ensure(
            JSON.stringify((image.metadata?.composition as { thumbnail?: unknown } | undefined)?.thumbnail) ===
              JSON.stringify(cues),
            "thumbnail_mismatch",
          );
      }
      const maps: Record<string, string> = {};
      for (const [j, pix] of [original, silhouette, parts, values].entries()) {
        const bytes = await sharp(pix, { raw: { width: size, height: size, channels: 4 } })
          .png()
          .toBuffer();
        const filename = u.key + "-" + ["original", "silhouette", "parts", "values"][j] + ".png";
        writeFileSync(path.join(out, filename), bytes);
        maps[filename] = sha(bytes);
        panels.push({
          input: await sharp(bytes).resize(128, 128, { kernel: "nearest" }).png().toBuffer(),
          left: j * 132,
          top: i * 132,
        });
      }
      evidence.push({
        key: u.key,
        recipeHash: sha(JSON.stringify(recipe)),
        names,
        maps,
        hidden: native?.hidden,
        hideChanged: native?.hideChanged,
        restored: native?.restored,
      });
    }
    await sharp({ create: { width: 528, height: rows.length * 132, channels: 3, background: "#23263c" } })
      .composite(panels)
      .png()
      .toFile(path.join(out, "comparison.png"));
    save(path.join(out, "proof.json"), evidence);
    if (thumbnails.length) save(path.join(out, "thumbnails.json"), thumbnails);
    if (features.length) save(path.join(out, "features.json"), features);
    console.log(
      "Replayed",
      evidence.length,
      "matches, native layer checks",
      evidence.filter((e) => e.hideChanged).length,
    );
  } finally {
    db.close();
  }
}
if (import.meta.main) await diagnostics(process.argv[2]!);

import path from "node:path";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import sharp from "sharp";
import { readZip } from "@/lib/zip";
import { canonicalDigest } from "@/domain/canonical-json";
import { openStudio } from "@/server/studio";
import { buildApi } from "@/server/api";
import { getRevision } from "@/server/catalog/assets";
import { status, manifest, row } from "@/server/project-workspace/sets/store";
import { applyPatch } from "@/server/project-workspace/sets/patch";
import { topology } from "@/server/project-workspace/sets/world";
import { EditSet } from "@/contracts/revision-sets";
import { load, save, sha } from "../../benchmarks/bench/base";
import { gifDelays } from "../../benchmarks/bench/media";
import {revisionSetRelease} from "@/server/release/release-service";
import { sourceStamp } from "../../benchmarks/bench/source";

const run = Bun.argv[2] ?? "live-1";
assert(/^live-\d+$/.test(run));
const root = path.resolve("artifacts/qa/asset-quality/08", run);
const file = (name: string) => path.join(root, name);
process.env.PIXELFORGE_DATA_DIR = file("local-data");
process.env.PIXELFORGE_LOG_DIR = file("logs");
process.env.PIXELFORGE_STARTER_DATA = "0";
process.env.PIXELFORGE_REVISION_SETS = "0";
const studio = openStudio(),
  api = buildApi(studio);
const { project: p, patch, reuse } = load<{ project: string; patch: string[]; reuse: string[] }>(file("expected.json"));
const base = "/api/v1/projects/" + p,
  sets = base + "/revision-sets";
const current = status(studio, p),
  active = current.set!;
const autumn = manifest(row(studio.db, p, active.id)),
  spring = manifest(row(studio.db, p, active.baseId!));
const maps: Buffer[] = [],
  poses: Buffer[] = [];
const gifs: unknown[] = [],
  stats: unknown[] = [];
const zipHashes: string[] = [],
  proofs: unknown[] = [];
try {
  assert.equal(current.enabled, false);
  assert.equal(current.current.id, active.id);
  assert.equal(active.calls, 1);
  assert.equal(active.total, 23);
  assert.deepEqual(active.batches.map(b=>[b.expected,b.completed]),[[8,8],[6,6]]);
  assert.equal(revisionSetRelease(studio.db,p)?.digest,autumn.packageDigest);
  assert.equal(revisionSetRelease(studio.db,p)?.total,active.total);
  assert.equal(active.patches + active.reused + active.reassembled, active.total);
  const list = await api.inject({
    url: "/api/v1/assets/search?projectId=" + p + "&deliverySet=" + active.id + "&limit=60&groupSkills=1",
  });
  assert.equal(list.statusCode, 200);
  assert.equal(list.json().total, 23);
  assert.deepEqual(
    list
      .json()
      .assets.map((a: { revisionId: string }) => a.revisionId)
      .sort(),
    autumn.entries
      .slice(0, 23)
      .map((e) => e.id)
      .sort(),
  );
  assert.equal(
    (await api.inject({ url: "/api/v1/projects/prj_wrong/revision-sets/" + active.id + "/download" })).statusCode,
    404,
  );
  assert.equal(
    (
      await api.inject({
        method: "POST",
        url: sets,
        payload: { kind: "modify", baseId: active.id, epoch: current.current.epoch, instruction: "another change" },
      })
    ).statusCode >= 400,
    true,
  );
  const get = (id: string) => getRevision(studio.db, p, id);
  const intent = EditSet.parse(
    JSON.parse(studio.queue.parts(active.jobId).find((x) => x.part_key === "intent")!.processed_json!),
  );
  const example = intent.wardrobe[0]!.exampleRevisionId;
  assert.equal(autumn.activeActions["tide-courier:e-walk"], example);
  assert.equal(Object.keys(autumn.activeActions).length, 12);
  assert.deepEqual(
    autumn.plan
      .filter((c) => c.method === "palette" || c.method === "costume")
      .map((c) => c.id)
      .sort(),
    patch.sort(),
  );
  for (const id of reuse) assert(autumn.entries.some((e) => e.id === id));
  for (const c of autumn.plan) {
    if (c.method === "reuse") {
      assert.equal(c.next, c.id);
      continue;
    }
    if (!["palette", "costume"].includes(c.method)) continue;
    const rev = get(c.id);
    const edited = applyPatch(
      rev,
      c.method === "palette"
        ? { kind: "palette", edit: intent.palette[0]! }
        : { kind: "costume", color: "#e5fff5", example },
    );
    assert.equal(sha(edited.graphic.png), get(c.next!).files.find((f) => f.fileKey === "prop")!.sha256);
    assert.equal(edited.proof.outside, 0);
    proofs.push({ id: c.id, proof: edited.proof });
  }
  const slots = studio.queue.parts(active.jobId).filter((x) => x.part_key.startsWith("rev_"));
  assert.equal(slots.length, 14);
  assert.equal(
    slots.reduce((n, x) => n + x.submit_count, 0),
    0,
  );
  const mapRows = [spring, autumn].map((m) => get(m.entries[22]!.id).payload);
  assert.equal(topology(mapRows[0]), topology(mapRows[1]));
  assert.deepEqual(spring.ground.layout, autumn.ground.layout);
  assert.deepEqual(
    spring.ground.objects.map(({ revisionId, ...v }) => v),
    autumn.ground.objects.map(({ revisionId, ...v }) => v),
  );
  for (const [k, m] of [spring, autumn].entries()) {
    const id = k ? active.id : active.baseId!;
    const res = await api.inject({ url: sets + "/" + id + "/download" });
    assert.equal(res.statusCode, 200);
    const bytes = res.rawPayload;
    zipHashes.push(sha(bytes));
    assert(bytes.equals(readFileSync(file(k ? "desktop-autumn.zip" : "spring.zip"))));
    if (k) assert(bytes.equals(readFileSync(file("mobile-autumn.zip"))));
    const zip = readZip(bytes);
    const obj = JSON.parse(new TextDecoder().decode(zip.read("manifest.json")));
    assert.equal(obj.packageDigest, m.packageDigest);
    let files = 0,
      pngs = 0,
      frames = 0;
    const chars: Buffer[] = [];
    for (const [idx, e] of m.entries.entries()) {
      assert.deepEqual(obj.payloads[e.id], get(e.id).payload);
      let raster: Uint8Array | undefined, meta;
      for (const f of e.files) {
        const item = zip.read(zip.paths.find((s) => s.startsWith(e.id + "/" + f.id + "."))!);
        assert.equal(sha(item), f.sha256);
        files++;
        if (f.mime === "image/png") {
          const image = sharp(item);
          const decoded = await image.raw().toBuffer({ resolveWithObject: true });
          assert(decoded.info.width > 0 && decoded.info.height > 0);
          pngs++;
          if (f.fileKey === "prop") raster = item;
        } else if (f.fileKey === "metadata") meta = JSON.parse(new TextDecoder().decode(item));
      }
      assert(raster);
      if (idx === 22) maps.push(Buffer.from(raster));
      if (meta.preview?.kind !== "animation") continue;
      const clip: { frames: { rect: [number, number, number, number]; durationMs: number }[]; playback: string } =
          meta.preview,
        prop = e.files.find((f) => f.fileKey === "prop")!;
      const result = await api.inject({ url: base + "/media/" + prop.id + "/download?format=gif" });
      assert.equal(result.statusCode, 200);
      const image = sharp(result.rawPayload, { animated: true }),
        info = await image.metadata();
      const pixels = await image.ensureAlpha().raw().toBuffer();
      assert.equal(info.pages, clip.frames.length);
      assert.deepEqual(info.delay, gifDelays(clip.frames.map((f: { durationMs: number }) => f.durationMs)));
      assert(clip.playback === "loop" ? info.loop === 0 : !result.rawPayload.includes(Buffer.from("NETSCAPE2.0")));
      let delta = 0,
        n = 0;
      for (const [i, f] of clip.frames.entries()) {
        const [left, top, width, height] = f.rect;
        const fragment: ReturnType<typeof sharp> = sharp(raster).extract({ left, top, width, height });
        assert.equal(info.width, width);
        assert.equal(info.pageHeight, height);
        if (idx >= 8 && idx <= 20 && idx !== 14 && i === 0) chars.push(await fragment.clone().png().toBuffer());
        const rgba: Buffer = await fragment.ensureAlpha().raw().toBuffer();
        for (let j = 3; j < rgba.length; j += 4) {
          const a: number = i * rgba.length + j;
          assert.equal(rgba[j]! >= 128, pixels[a]! >= 128);
          if (pixels[a]) {
            for (let ch = 1; ch <= 3; ch++) {
              delta += Math.abs(rgba[j - ch]! - pixels[a - ch]!);
              n++;
            }
          }
        }
      }
      assert(n > 0 && delta / n <= 12);
      frames += clip.frames.length;
      gifs.push({
        revisionId: e.id,
        hash: sha(result.rawPayload),
        frames: info.pages,
        delays: info.delay,
        loop: info.loop,
        meanError: delta / n,
      });
    }
    assert.equal(chars.length, 12);
    if (k) {
      const white = autumn.entries[14]!,
        raster = white.files.find((f) => f.fileKey === "prop")!;
      chars[4] = await sharp(zip.read(white.id + "/" + raster.id + ".png"))
        .extract({ left: 0, top: 0, width: 64, height: 64 })
        .png()
        .toBuffer();
    }
    poses.push(
      await sharp({ create: { width: 256, height: 192, channels: 4, background: "#141e31" } })
        .composite(chars.map((input, i) => ({ input, left: (i % 4) * 64, top: Math.floor(i / 4) * 64 })))
        .png()
        .toBuffer(),
    );
    stats.push({ id, files, pngs, frames, visible: m.visible, package: m.packageDigest });
  }
  for (const [name, images, width] of [
    ["maps", maps, 224],
    ["courier", poses, 256],
  ] as const) {
    const png = await sharp({ create: { width: width * 2 + 6, height: 192, channels: 4, background: "#081323" } })
      .composite(images.map((input, i) => ({ input, left: i * (width + 6), top: 0 })))
      .png()
      .toBuffer();
    await sharp(png)
      .resize((width * 2 + 6) * 3, undefined, { kernel: "nearest" })
      .toFile(file(name + ".png"));
  }
  const report = {
    ...sourceStamp(),
    stats,
    zipHashes,
    gifs,
    proofs,
    layout: topology(mapRows[0]),
    bindings: canonicalDigest(spring.ground.objects.map(({ revisionId, ...o }) => o)),
    library: list.json().total,
    active: current.current,
    modelRuns: active.calls,
  };
  save(file("verified.json"), report);
  console.log({ stats, zipHashes, proofs: proofs.length, gifs: gifs.length, source: report.source });
} finally {
  await api.close();
  studio.db.close();
}

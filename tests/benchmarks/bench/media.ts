import path from "node:path";
import { copyFile, writeFile } from "node:fs/promises";
import sharp from "sharp";
import type { SlotOutput } from "@/contracts/asset-plan";
import { withAseprite } from "@/server/generation/engines/aseprite/runtime";
import { readAsepriteHeader } from "@/lib/media/aseprite";
import { ensure, sha, type Unit } from "./base";
import type { Bench } from "./live";

type NativeInfo = {
  width: number;
  height: number;
  frameCount: number;
  layers: unknown[];
  frames: { durationMs: number }[];
};
export function gifDelays(ms: number[]) {
  let elapsed = 0,
    encoded = 0;
  return ms.map((duration) => {
    elapsed += duration;
    const delay = Math.max(10, Math.round(elapsed / 10) * 10 - encoded);
    encoded += delay;
    return delay;
  });
}
export type Media = {
  assetId: string;
  revisionId: string;
  fileId: string;
  png: string;
  stage: string;
  files: Record<string, { fileId: string; sha256: string; bytes: number }>;
  frames: { rect: number[]; durationMs: number }[];
  playback: string;
  denied?: number;
  gif?: { loop: number | null; delay: number[]; frameHashes: string[] };
  native?: { frames: number; layers: number; opened: boolean };
  sourceFrames?: string[];
};

export async function archive(ctx: Bench, unit: Unit, stage: string, output: SlotOutput, record: Media) {
  const { item, key } = unit;
  const dir = path.join(ctx.dir, key);
  const project = ctx.run.units[key]!.projectId;
  const get = (p: string, id: string, format: string) =>
    ctx.app.inject({ url: "/api/v1/projects/" + p + "/media/" + id + "/download?format=" + format });
  const download = async (id: string, ext: string, hash?: string) => {
    const res = await get(project, id, ext);
    ensure(res.statusCode === 200, "download_" + ext + "_" + res.statusCode);
    const bytes = res.rawPayload,
      name = stage + "." + ext;
    const digest = sha(bytes);
    record.files[name] = { fileId: id, sha256: digest, bytes: bytes.length };
    await writeFile(path.join(dir, name), bytes);
    ensure(!hash || digest === hash, "hash_" + ext);
    return bytes;
  };
  const png = await download(output.fileId, "png", output.sha256);
  record.denied = (await get(ctx.run.frozen[item.id]!.baseProject, output.fileId, "png")).statusCode;
  ensure(record.denied === 404 || record.denied === 403, "unauthorized_read");
  const info = await sharp(png).metadata();
  ensure(
    info.hasAlpha && info.format === "png" && info.width === output.width && info.height === output.height,
    "png_header",
  );
  const { size } = item;
  const preview = output.preview;
  const animation = preview?.kind === "animation" ? preview : null;
  record.playback = animation?.playback ?? "still";
  record.frames = animation?.frames.map((f) => ({ rect: f.rect, durationMs: f.durationMs ?? 100 })) ?? [
    { rect: [0, 0, info.width, info.height], durationMs: 0 },
  ];
  const durations = record.frames.map((frame) => frame.durationMs);
  const raw = await sharp(png).toColourspace("srgb").ensureAlpha().raw().toBuffer();
  let visible = 0;
  for (let i = 3; i < raw.length; i += 4) if (raw[i]) visible++;
  ensure(visible && visible < raw.length / 4, "invalid_alpha");
  const frames = record.frames.map(({ rect }) => {
    const [x, y, w, h] = rect;
    ensure(
      w === size &&
        h === size &&
        x !== undefined &&
        y !== undefined &&
        x >= 0 &&
        y >= 0 &&
        x + w <= info.width &&
        y + h <= info.height,
      "frame_bounds",
    );
    const pixels = Buffer.alloc(w * h * 4);
    for (let row = 0; row < h; row++) {
      const start = ((y + row) * info.width + x) * 4;
      raw.copy(pixels, row * w * 4, start, start + w * 4);
    }
    return pixels;
  });
  record.sourceFrames = frames.map(sha);
  if (output.metadataFileId) await download(output.metadataFileId, "json", output.metadataSha256);
  if (unit.route === "aseprite") ensure(output.sourceFiles?.length === 1, "source_missing");
  for (const source of output.sourceFiles ?? []) {
    const native = await download(source.fileId, "aseprite", source.sha256);
    const header = readAsepriteHeader(native);
    ensure(header?.width === size && header.height === size && header.frames === frames.length, "source_header");
    await withAseprite(ctx.studio.config.paths.staging, AbortSignal.timeout(30000), async (session, tmp) => {
      const file = path.join(tmp, "open.aseprite");
      await copyFile(path.join(dir, stage + ".aseprite"), file);
      await session.call("sprite.manage", { op: "open", path: file });
      const o = await session.call<NativeInfo>("sprite.info", { includePalette: false });
      record.native = { frames: o.frameCount, layers: o.layers.length, opened: true };
      ensure(
        o.frameCount === frames.length && o.width === size && o.height === size && o.layers.length,
        "source_reopen",
      );
      ensure(
        !animation || JSON.stringify(o.frames.map((f) => f.durationMs)) === JSON.stringify(durations),
        "source_timing",
      );
    });
  }
  if (animation) {
    const gif = await download(output.fileId, "gif");
    const decoder = sharp(gif, { animated: true });
    const meta = await decoder.metadata();
    const decoded = await decoder.toColourspace("srgb").ensureAlpha().raw().toBuffer();
    const stride = size * size * 4;
    const pages = frames.map((_, i) => decoded.subarray(i * stride, (i + 1) * stride));
    record.gif = { loop: meta.loop ?? null, delay: meta.delay ?? [], frameHashes: pages.map(sha) };
    ensure(
      meta.pages === frames.length && meta.width === size && meta.pageHeight === size && frames.length >= 2,
      "gif_frames",
    );
    ensure(JSON.stringify(meta.delay) === JSON.stringify(gifDelays(durations)), "gif_timing");
    ensure(animation.playback === "loop" ? meta.loop === 0 : !gif.includes(Buffer.from("NETSCAPE2.0")), "gif_playback");
    for (const [i, page] of pages.entries()) {
      // Ignore RGB under transparency and allow palette quantization.
      const expected = frames[i]!;
      let delta = 0,
        count = 0;
      for (let j = 3; j < stride; j += 4) {
        ensure(expected[j]! >= 128 === page[j]! >= 128, "gif_silhouette");
        if (page[j])
          for (let c = j - 3; c < j; c++) {
            delta += Math.abs(page[c]! - expected[c]!);
            count++;
          }
      }
      ensure(delta <= count * 12, "gif_frame_mismatch");
    }
  }
  ensure(record.playback === item.playback, "playback_mismatch");
}

import { expect, test } from "bun:test";
import { decode } from "fast-png";
import { parseRevisionPayload } from "@/contracts";
import type { ReferencePose } from "@/contracts/reference-derivation";
import { sha256Hex } from "@/domain/manifest/verify-files";
import { createImage, encodePng, fillRect, setPixel } from "@/lib/media/png";
import { inspectFrames, readAtlas } from "@/lib/media/frame-quality";
import { checkLoop } from "./animation/loop-continuity";
import { renderReferenceIdle } from "./reference-idle";

const pose: ReferencePose = { direction: "S", handedness: "right", feature: "gold clasp", headHeight: 16 };
const bounds: [number, number, number, number] = [18, 8, 28, 49];

function source() {
  const image = createImage(64, 64);
  fillRect(image, 21, 8, 22, 16, [155, 94, 15, 255]);
  setPixel(image, 39, 17, [255, 12, 13, 200]);
  fillRect(image, 18, 24, 28, 20, [22, 133, 150, 255]);
  setPixel(image, 23, 29, [255, 255, 0, 255]);
  for (const x of [21, 36]) fillRect(image, x, 44, 7, 13, [48, 19, 37, 255]);
  return image;
}

test("a local design preserves the exact PNG and stores a still item with a ground pivot", async () => {
  const png = encodePng(source());
  const hash = sha256Hex(png);
  const design = await renderReferenceIdle(png, bounds, pose, "design");
  expect(design.png).toEqual(png);
  expect(design.raster).toEqual({ version: "raster/1", sha256: hash, width: 64, height: 64, pivot: [32, 56] });
  expect(design.spec).toMatchObject({ form: "still", size: 64, variant: { direction: "S" } });
  expect(parseRevisionPayload(design.family, design.kind, design.payload).success).toBe(true);
  expect(design.payload).toMatchObject({ representations: [{ fileId: "prop", pivot: [32, 56] }] });
});

function cells(png: Uint8Array) {
  const { data, width, height, channels } = decode(png);
  expect([width, height, channels]).toEqual([256, 64, 4]);
  return Array.from({ length: 4 }, (_, i) => {
    const frame = Buffer.alloc(64 * 64 * 4);
    for (let y = 0; y < 64; y++) {
      const start = (y * width + i * 64) * 4;
      frame.set(data.subarray(start, start + 64 * 4), y * 64 * 4);
    }
    return frame;
  });
}

// Compression and expansion may change a colour's vertical run length only.
function column(frame: Buffer, x: number) {
  const colors: number[] = [];
  for (let y = 0; y < 64; y++) {
    const color = frame.readUInt32BE((y * 64 + x) * 4);
    if (colors.at(-1) !== color) colors.push(color);
  }
  return colors;
}

test("the exported loop preserves every column, head, asymmetric markers, feet, frame order and timing", async () => {
  const image = source();
  const original = Buffer.from(image.data);
  const png = encodePng(image);
  const idle = await renderReferenceIdle(png, bounds, pose, "idle");
  expect(idle.kind).toBe("clip");
  if (idle.kind !== "clip") throw Error("missing clip");
  expect(parseRevisionPayload(idle.family, idle.kind, idle.payload).success).toBe(true);
  expect(idle.payload).toMatchObject({ action: "idle", direction: "S", playback: "loop", pivot: [32, 56] });
  expect(idle.raster.sha256).toBe(sha256Hex(idle.png));
  const preview = idle.raster.preview!;
  expect(preview.playback).toBe("loop");
  expect(preview.frames.map(f => f.durationMs)).toEqual([330, 250, 380, 250]);
  const frames = cells(idle.png);
  expect(frames[0]!.equals(original)).toBe(true);
  expect(frames[2]!.equals(original)).toBe(true);
  expect(checkLoop(frames, 64)?.jump).toBe(false);
  const inspected = inspectFrames(await readAtlas(idle.png), preview.frames);
  expect(inspected.summary).toEqual({ frames: 4, unique: 3, repeated: [], jumps: [], empty: [], frozen: false });
  expect(inspected.samples.map(frame => frame.bottom)).toEqual([56, 56, 56, 56]);
  frames.forEach((frame, i) => {
    const dy = [0, -1, 0, 1][i]!;
    const rect: [number, number, number, number] = [64 * i, 0, 64, 64];
    expect(preview.frames[i]!.rect).toEqual(rect);
    expect(idle.payload.frames[i]).toMatchObject({ durationMs: preview.frames[i]!.durationMs, rootOffset: [0, 0],
      layers: [{ rect, fileId: "prop", offset: [0, 0] }] });
    expect(frame.subarray((8 + dy) * 256, (24 + dy) * 256).equals(original.subarray(8 * 256, 24 * 256))).toBe(true);
    expect(frame.subarray(39 * 256).equals(original.subarray(39 * 256))).toBe(true);
    for (let x = 0; x < 64; x++) expect(column(frame, x)).toEqual(column(original, x));
  });
  expect(sha256Hex(png)).toBe(sha256Hex(encodePng(source())));
  for (const direction of ["N", "E", "W"] as const) {
    const other = await renderReferenceIdle(png, bounds, { ...pose, direction }, "idle");
    expect(other.raster.sha256).toBe(idle.raster.sha256);
    expect(other.payload).toMatchObject({ direction });
  }
});

test("dense garments grow in two stages without dropping the single-pixel clasp or shifting the feet", async () => {
  const image = source();
  for (let y = 24; y < 44; y++) fillRect(image, 18, y, 28, 1, [22, 133, y, 255]);
  setPixel(image, 23, 29, [255, 255, 0, 255]);
  const original = Buffer.from(image.data);
  for (const margin of [8, 1]) {
    const ref = createImage(64, 64);
    ref.data.set(original.subarray((8 - margin) * 256));
    const idle = await renderReferenceIdle(encodePng(ref), [18, margin, 28, 49], pose, "idle");
    const frames = cells(idle.png);
    expect(checkLoop(frames, 64)?.jump).toBe(false);
    frames.forEach((frame, i) => {
      const rise = (margin === 1 ? [0, 1, 0, 1] : [0, 1, 2, 1])[i]!;
      const y = margin - rise;
      expect(frame.subarray(y * 256, (y + 16) * 256).equals(original.subarray(8 * 256, 24 * 256))).toBe(true);
      expect(frame.subarray((margin + 31) * 256).equals(ref.data.subarray((margin + 31) * 256))).toBe(true);
      for (let x = 0; x < 64; x++) {
        const sequence = column(frame, x);
        if (sequence[0]) sequence.unshift(0); // A one-row margin disappears on inhalation.
        expect(sequence).toEqual(column(original, x));
      }
      let clasp = 0;
      for (let y = 0; y < 64; y++) if (frame.readUInt32BE((y * 64 + 23) * 4) === 0xffff00ff) clasp++;
      expect(clasp).toBe(1);
    });
  }
});

test("rejects unsupported rasters, stale bounds and unsafe torso cuts before saving a design or a loop", async () => {
  const png = encodePng(source());
  const gap = source();
  fillRect(gap, 0, 24, 64, 1, [0, 0, 0, 0]);
  const striped = source();
  for (let y = 24; y < 44; y++) setPixel(striped, 28, y, [y, 30, 40, 255]);
  const opaque = source();
  fillRect(opaque, 0, 0, 64, 64, [12, 34, 56, 255]);
  for (const mode of ["design", "idle"] as const) {
    for (const run of [
      () => renderReferenceIdle(png, [17, 8, 28, 49], pose, mode),
      () => renderReferenceIdle(png, [18, 0, 28, 49], pose, mode),
      () => renderReferenceIdle(png, bounds, { ...pose, headHeight: 42 }, mode),
      () => renderReferenceIdle(png, bounds, { ...pose, feature: "" }, mode),
      () => renderReferenceIdle(encodePng(createImage(32, 32)), bounds, pose, mode),
      () => renderReferenceIdle(encodePng(opaque), [0, 0, 64, 64], pose, mode),
      () => renderReferenceIdle(encodePng(gap), bounds, pose, mode),
      () => renderReferenceIdle(encodePng(striped), bounds, pose, mode),
      () => renderReferenceIdle(png.slice(0, 70), bounds, pose, mode),
    ]) await expect(run()).rejects.toMatchObject({
      code: "validation_failed", details: { reason: "reference_pose" },
    });
  }
});

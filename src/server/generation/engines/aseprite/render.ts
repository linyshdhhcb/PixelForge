import { clipPlayback } from "@/domain/production/animation-playback";
import { checkLoop } from "../animation/loop-continuity";
import { animationGraphic } from "../animation/character-animation";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { compileGrid } from "@pebbly/aseprite-ai-artist/dist/lib/grid.js";
import { decode } from "fast-png";
import type { AssetSpec } from "@/contracts/asset-plan";
import { readAsepriteHeader } from "@/lib/media/aseprite";
import { DomainFailure } from "../../../errors";
import { resolveFrameDurations } from "../animation/frame-timing";
import { rasterImage, type Graphic } from "../pixelbolt/pixelbolt";
import { ppaeStrip } from "../ppae/ppae-raster";
import { expandGridRows, type AsepriteDrawing } from "./recipe";
import { withAseprite } from "./runtime";

type NativeInfo = {
  width: number;
  height: number;
  frameCount: number;
  layers: { name: string }[];
  frames: { durationMs: number }[];
  tags: { name: string; from: number; to: number; repeats: number }[];
};

function invalid(reason: string): never {
  throw new DomainFailure("validation_failed", "Aseprite artwork did not pass native validation.", { reason });
}

export type NativeDrawing = {
  palette: string[];
  layers: string[];
  pivot: [number, number];
  frames: { durationMs: number; beat?: number; keyAtMs?: number; ops: Record<string, unknown>[][] }[];
  motionDriver?: string;
  loopCheck?: { adjusted: boolean };
};

export function renderAseprite(drawing: AsepriteDrawing, spec: AssetSpec, directory: string, signal: AbortSignal, expectedRuntime?: string) {
  const legend = Object.fromEntries(drawing.colors.map((color, index) => ["ABCDEFGHIJKLMNOP"[index]!, color]));
  const canvas = { width: spec.size, height: spec.size };
  const frames = drawing.frames.map(frame => {
    const changes = new Map(frame.changes.map(change => [change.layer, change]));
    const ops = drawing.layers.map((layer, index) => {
      const change = changes.get(index);
      if (change?.hidden) return [];
      const grid = change?.grid ?? layer.grid;
      const x = grid.x + (change?.dx ?? 0);
      const rows = expandGridRows(grid.rows, spec.size - x);
      if (!rows) invalid("aseprite_invalid_grid");
      return compileGrid({ rows, x, y: grid.y + (change?.dy ?? 0), legend, transparent: "skip" }, canvas).ops;
    });
    return { durationMs: frame.durationMs, beat: frame.beat, ops };
  });
  return renderNativeDrawing({ palette: drawing.colors, pivot: drawing.pivot,
    layers: drawing.layers.map(layer => layer.name), frames }, spec, directory, signal, expectedRuntime);
}

export function renderNativeDrawing(drawing: NativeDrawing, spec: AssetSpec, directory: string, signal: AbortSignal, expectedRuntime?: string,
  captureLayer?: (name: string, pixels: Uint8Array) => void, tracks?: ReadonlySet<string>) {
  return withAseprite(directory, signal, async (session, work) => {
    const runtimeVersion = session.hello?.asepriteVersion;
    if (!runtimeVersion || (expectedRuntime && expectedRuntime !== runtimeVersion)) {
      throw new DomainFailure("capability_missing", "Restore the Aseprite version used to prepare this artwork.",
        { reason: "aseprite_version_mismatch" });
    }
    const { size } = spec;
    const count = drawing.frames.length;
    const duration = resolveFrameDurations(drawing.frames.map(frame => frame.durationMs), spec.variant);
    const playback = clipPlayback(spec);
    const tag = spec.variant.action ?? (playback === "loop" ? "loop" : "play-once");
    const canvas = { width: size, height: size };
    await session.call("sprite.manage", { op: "new", ...canvas, colorMode: "rgb" });
    await session.call("palette.set", { colors: drawing.palette, replace: true });
    const initial = await session.call<NativeInfo>("sprite.info", { includePalette: false });
    const firstLayer = initial.layers[0]?.name;
    if (!firstLayer) invalid("aseprite_missing_canvas_layer");
    await session.call("layer.apply", { batch: drawing.layers.map((name, i) => i === 0
      ? { op: "rename", name: firstLayer, newName: name } : { op: "create", name }) });
    if (count > 1) {
      await session.call("frame.apply", { op: "add", count: count - 1 });
      await session.call("frame.apply", { op: "set_duration", durations: duration });
      await session.call("tag.apply", { op: "create", name: tag, from: 1, to: count, direction: "forward", repeats: playback === "loop" ? 0 : 1 });
    } else {
      await session.call("frame.apply", { op: "set_duration", durations: duration });
    }
    for (const [i, frame] of drawing.frames.entries()) {
      for (const [index, ops] of frame.ops.entries()) {
        if (ops.length) await session.call("draw.batch", { layer: drawing.layers[index], frame: i + 1, paletteLock: false, ops });
      }
    }
    const source = path.join(work, "artwork.aseprite");
    await session.call("sprite.manage", { op: "save_as", path: source });
    const bytes = await readFile(source);
    const header = readAsepriteHeader(bytes);
    if (header?.width !== size || header.height !== size || header.frames !== count) invalid("aseprite_source_header_invalid");
    await session.call("sprite.manage", { op: "close" });
    await session.call("sprite.manage", { op: "open", path: source });
    const info = await session.call<NativeInfo>("sprite.info", { includePalette: false });
    if (info.width !== size || info.height !== size || info.frameCount !== count ||
      JSON.stringify(info.layers.map(layer => layer.name)) !== JSON.stringify(drawing.layers) ||
      JSON.stringify(info.frames.map(frame => frame.durationMs)) !== JSON.stringify(duration) ||
      (count > 1 && !info.tags.some(item => item.name === tag && item.from === 1 && item.to === count &&
        item.repeats === (playback === "loop" ? 0 : 1)))) invalid("aseprite_source_structure_invalid");

    const frames = [];
    for (let i = 0; i < count; i++) {
      const frameFile = path.join(work, "frame.png");
      await session.call("export.run", { op: "png", path: frameFile, frame: i + 1, scale: 1 });
      const frame = decode(await readFile(frameFile));
      if (frame.width !== size || frame.height !== size || frame.depth !== 8 ||
          !(frame.data instanceof Uint8Array)) invalid("aseprite_invalid_frame");
      if (frame.channels === 3) invalid("aseprite_frame_needs_transparency");
      if (frame.channels !== 4) invalid("aseprite_invalid_frame");
      if (!frame.data.some((value, idx) => idx % 4 === 3 && value < 255)) invalid("aseprite_frame_needs_transparency");
      frames.push({ pixels: frame.data, durationMs: duration[i]!, pivot: drawing.pivot, anchors: {} });
    }
    const continuity = drawing.loopCheck && playback === "loop" ? checkLoop(frames.map(frame => frame.pixels), size) : undefined;
    const first = frames[0]!.pixels;
    const previewPixels = frames.find(frame => frame.pixels.some((value, i) => i % 4 === 3 && value !== 0))?.pixels;
    if (!previewPixels) invalid("aseprite_artwork_is_empty");
    const metadata = { source: "agent-authored-aseprite", asepriteVersion: runtimeVersion, authoredLayers: drawing.layers,
      ...(drawing.motionDriver && { motionDriver: drawing.motionDriver }),
      ...(continuity && { loopContinuity: { ...continuity, adjusted: drawing.loopCheck!.adjusted } }),
      ...(count > 1 && { playback, animationTag: tag, animationBeats: drawing.frames.flatMap((frame, index) =>
        frame.beat === undefined ? [] : [{ frame: index, label: spec.animation?.beats?.[frame.beat] }]) }) };
    const sourceFiles = [{ format: "aseprite" as const, bytes }];
    let graphic: Graphic;
    if (count === 1) {
      graphic = { ...rasterImage(first, size, size), pivot: drawing.pivot, metadata, sourceFiles };
    } else if (spec.profile === "character" && spec.production !== "portrait") {
      graphic = { ...animationGraphic(spec, frames, playback, metadata, { atlasColumns: 8 }), sourceFiles };
    } else {
      if (frames.every(frame => Buffer.from(first).equals(frame.pixels))) invalid("animation_frames_must_move");
      const { graphic: atlas, rects } = ppaeStrip(frames, size, frames.map((_, index) => "frame-" + (index + 1)), undefined, 2, 8);
      graphic = { ...atlas, pivot: drawing.pivot, metadata, sourceFiles, preview: { kind: "animation", playback,
        frames: rects.map((frame, index) => ({ ...frame, durationMs: duration[index]! })) } };
    }
    if (captureLayer && (count === 1 || tracks)) {
      // Inspect the saved document, not a second rasterizer's approximation of the geometry.
      for (const [index, name] of drawing.layers.entries()) {
        if (tracks && !tracks.has(name)) continue;
        await session.call("layer.apply", { batch: drawing.layers.map(layer => ({ op: "set", name: layer, visible: layer === name })) });
        const layerPath = path.join(work, "layer-" + index + ".png");
        for (let i = 0; i < count; i++) {
          signal.throwIfAborted();
          await session.call("export.run", { op: "png", path: layerPath, frame: i + 1, scale: 1 });
          const layer = decode(await readFile(layerPath));
          if (layer.channels !== 4 || !(layer.data instanceof Uint8Array) || layer.width !== size || layer.height !== size) invalid("aseprite_invalid_layer");
          captureLayer(name, layer.data);
        }
      }
    }
    return { graphic, previewPixels, frames, runtimeVersion };
  });
}

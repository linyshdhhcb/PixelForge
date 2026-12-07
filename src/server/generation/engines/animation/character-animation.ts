import { DurationMs } from "@/contracts/common";
import type { AssetSpec } from "@/contracts/asset-plan";
import { canonicalDigest } from "@/domain/canonical-json";
import { DomainFailure } from "../../../errors";
import type { Graphic } from "../pixelbolt/pixelbolt";
import { ppaeStrip, type ImageFrame } from "../ppae/ppae-raster";

export type MotionFrame = ImageFrame & { durationMs: number; events?: string[] };

export function animationIssue(reason: string) {
  return new DomainFailure("validation_failed", "Character animation failed validation", { reason });
}

export function characterSourceDigest(spec: AssetSpec, version: string, color: string) {
  const { key, production, archetype, size, palette } = spec;
  return canonicalDigest({ key, production, archetype, size, palette, color, version });
}

export function animationGraphic(spec: AssetSpec, frames: MotionFrame[], playback: "loop" | "once",
  metadata: Record<string, unknown>, { allowIdenticalPixels = false, minColors = 2, atlasColumns = frames.length } = {}): Graphic {
  const { size, variant: { action, direction, frameDurationMs, frameEdit } } = spec;
  const first = frames[0];
  if (!first || frames.length < 2 || !action || !direction) throw animationIssue("missing_frames");
  const pivot = first.pivot;
  const inside = (point: number[]) => point.every(coord => Number.isInteger(coord) && coord >= 0 && coord < size);
  const invalid = frames.some(({ pixels, pivot: anchor, anchors, durationMs }) => {
    if (pixels.length !== size * size * 4 || !inside(anchor) || !inside(pivot) || anchor.some((p, i) => p !== pivot[i]) ||
      !Object.values(anchors).every(inside) || !DurationMs.safeParse(durationMs).success) return true;
    let foreground = 0;
    for (let i = 3; i < pixels.length; i += 4) foreground += Number(pixels[i]! > 0);
    return foreground < 16 || foreground >= size * size;
  });
  if (invalid || (!allowIdenticalPixels && frames.every(frame => frame.pixels.every((value, index) => value === first.pixels[index])))) {
    throw animationIssue(invalid ? "invalid_frame_geometry" : "identical_animation_frames");
  }
  const { graphic, rects } = ppaeStrip(frames, size, frames.map((_, i) => `f${i + 1}`), undefined, minColors, atlasColumns);
  const timed = rects.map((frame, i) => ({ ...frame, durationMs: i === frameEdit?.index
    ? frameEdit.durationMs : frameDurationMs ?? frames[i]!.durationMs }));
  let totalDurationMs = 0;
  const markers = timed.flatMap((frame, index) => {
    const atMs = totalDurationMs;
    totalDurationMs += frame.durationMs;
    return (frames[index]!.events ?? []).map(name => ({ name, frameId: frame.name, atMs }));
  });
  return {
    ...graphic, pivot, preview: { kind: "animation", playback, frames: timed },
    metadata: { ...metadata, action, direction, pivot, playback, totalDurationMs, markers, logicalSize: [size, size],
      anchorPoints: frames.map(frame => frame.anchors) },
    catalog: { family: "character", kind: "clip", payload: {
      rigRevisionId: null, motionRevisionId: null, action, direction, state: null, stance: null,
      logicalSize: [size, size], pivot, margins: { left: 0, top: 0, right: 0, bottom: 0 }, playback, events: [],
      frames: timed.map(({ name, rect, durationMs }, index) => ({
        frameId: name, durationMs, layers: [{ partId: "body", fileId: "prop", rect, offset: [0, 0] }],
        sockets: Object.entries(frames[index]!.anchors).filter(([key]) => key !== "ground")
          .map(([socketId, at]) => ({ socketId, at, hidden: false })), rootOffset: [0, 0],
      })),
    } },
  };
}

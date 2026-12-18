import { test, expect } from "bun:test";
import { animationClock } from "@/lib/media/animation-clock";
import type { AssetSpec } from "@/contracts/asset-plan";
import { pinMotion } from "./engine";
import { motionTrace, timing } from "./timeline";
import { performanceReport, type Performance } from "./performance";
import { lockedEngine, routeEngine } from "../registry";
import { motionDocument, MotionDraft, renderArticulated } from "./articulated";

const spec: AssetSpec = {
  key: "object",
  name: "Assembly",
  profile: "prop",
  form: "clip",
  description: "move",
  size: 32,
  variant: { key: "default", label: "move" },
  palette: { policy: "guided", colors: [] },
  animation: { playback: "once" },
};
const performance: Performance = {
  driver: "bar",
  fixed: ["mount"],
  followers: [],
  events: [{ part: "bar", key: 1, kind: "stop" }],
  principles: ["articulation"],
  end: "hold",
};
const input = MotionDraft.parse({
  drawing: {
    pivot: { x: 15, y: 16 },
    parts: [
      {
        name: "mount",
        material: "wood",
        role: "body",
        shapes: [{ op: "rect", tone: "base", x: 8, y: 16, w: 16, h: 4 }],
      },
      {
        name: "bar",
        parent: "mount",
        pivot: { x: 15, y: 16 },
        material: "wood",
        role: "detail",
        shapes: [{ op: "rect", tone: "light", x: 13, y: 6, w: 4, h: 10 }],
      },
    ],
    materials: [{ name: "wood", base: "#703719", light: "#ba8041" }],
    motion: {
      driver: "bar",
      durationMs: 815,
      poses: [
        { atMs: 0, changes: [] },
        { atMs: 525, changes: [{ part: "bar", angle: 40 }] },
      ],
    },
  },
  performance,
});
function square(x: number) {
  const f = new Uint8Array(16 * 16 * 4);
  for (let y = 4; y < 7; y++) for (let j = x; j < x + 3; j++) f[(y * 16 + j) * 4 + 3] = 255;
  return f;
}
test("centisecond export is measured at every boundary and never stretches impossible holds", () => {
  const holds = Array.from({ length: 301 }, (_, i) => 11 + (i % 27));
  expect(Math.max(...timing(holds).errorMs!.map(Math.abs))).toBeLessThanOrEqual(5);
  expect(animationClock([40, 1, 4, 1, 40]).delays).toBeNull();
  expect(() => timing([40, 1, 4, 1])).toThrow(/Frame 2/);
  for (const invalid of [NaN, -2, 0, 2.5, 65536]) expect(() => animationClock([invalid])).toThrow();
});
test("motion v1 is pinned independently of the current environment and original playback", () => {
  const original = routeEngine(spec, "pixelbolt")!;
  const next = pinMotion(original, spec)!;
  expect(lockedEngine(original, spec)?.version).toBe(original.version);
  expect(lockedEngine(next, spec)?.version).toBe(original.version + "+motion.1");
  expect(lockedEngine(next, { ...spec, animation: { playback: "loop" } })).toBeUndefined();
  expect(lockedEngine({ ...next, version: original.version }, spec)).toBeUndefined();
});
test("the exact key time and endpoint hold survive an adaptive native timeline and Pixelbolt rendering", async () => {
  const { doc, holds, keys } = motionDocument(spec, input);
  expect(doc.frames.length).toBeGreaterThan(2);
  expect(timing(holds).boundaries[keys[1]!]).toBe(525);
  expect(holds.at(-1)).toBe(290);
  const result = await renderArticulated(spec, input, ".", new AbortController().signal);
  expect(result.graphic.metadata?.performance).toMatchObject({
    clock: { totalMs: 815 },
    events: [{ part: "bar", atMs: 525 }],
    drift: [{ part: "mount", pixels: 0 }],
  });
  expect(motionDocument({ ...spec, frameCount: 16 }, input).holds.length).toBe(16);
});
test("local loop trace ignores RGB in transparent cells, preserves flashes and catches an abrupt wrap", () => {
  const a = [1, 2, 3, 4, 5, 6, 7, 8].map(square);
  const h = a.map(() => 70);
  expect(motionTrace(a, 16, h, true).jump).toBe(true);
  expect(motionTrace(a, 16, h, false).jump).toBe(false);
  const clear = new Uint8Array(1024);
  clear[0] = 255;
  expect(motionTrace([new Uint8Array(1024), clear], 16, [30, 30], true).changed).toBe(0);
  expect(motionTrace([square(0), clear, square(0), clear], 16, [40, 30, 40, 30], true).jump).toBe(false);
});
test("fixed drift, hidden drivers and rigid translations cannot substitute for articulated motion", () => {
  const frames = [2, 3, 4].map(square);
  const call = (base: Uint8Array[], driver: Uint8Array[]) =>
    performanceReport(
      { ...spec, size: 16 },
      performance,
      [{ name: "mount" }, { name: "bar" }],
      frames,
      [30, 50, 100],
      [0, 1, 2],
      [[], [], []],
      (n) => (n === "mount" ? base : driver),
    );
  const fixed = frames.map(() => square(12));
  expect(() => call(frames, frames)).toThrow(/Fixed part/);
  expect(() => call(fixed, fixed)).toThrow(/visible/);
  expect(() => call(fixed, frames)).toThrow(/only translates/);
});

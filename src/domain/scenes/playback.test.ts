import { expect, test } from "bun:test";
import { SceneRequest, type SceneSnapshot, type SceneMotion } from "@/contracts/scene-preview";
import { advance, control, initial, pose, replay } from "./playback";

function example() {
  const motion = { playback: "loop", frames: [40, 60, 20].map((durationMs) => ({ durationMs })) } as SceneMotion;
  return {
    board: { entry: [8, 24], goal: [8, 8], tile: 16, rows: 2, columns: 2, blocked: [[1, 1]] },
    interaction: { ...motion, radius: 4 },
    moves: { "N-idle": motion, "N-walk": motion, "E-walk": motion, "N-cast": { ...motion, playback: "once" } },
  } as unknown as SceneSnapshot;
}
test("preview respects irregular frame durations, edge collision and the repeat boundary", () => {
  const s = example(),
    v = initial(s);
  expect([0, 39, 40, 99, 100, 119, 120].map((t) => pose(s.interaction, t).index)).toEqual([0, 0, 1, 1, 2, 2, 0]);
  control(s, v, "E");
  advance(s, v, 2000);
  expect(v.foot).toEqual([15, 24]);
  expect(v.hit).toBe(true);
  expect(() => advance(s, v, -5)).toThrow("invalid_step");
  expect(() => advance(s, v, Infinity)).toThrow("invalid_step");
  expect(SceneRequest.safeParse({ setId: "../foo" }).success).toBe(false);
});
test("one-shot actions do not retrigger on hold and return to idle at exact time", () => {
  const s = example();
  const out = replay(s, [
    { input: "interact", ms: 0 },
    { input: "N", ms: 256 },
    { input: "stop", ms: 0 },
    { input: "interact", ms: 10 },
    { input: "interact", ms: 10 },
    { input: "cast", ms: 80 },
    { input: "cast", ms: 43 },
  ]);
  expect(out.map((r) => r.accepted)).toEqual([false, true, true, true, false, true, false]);
  expect(out[1]!.foot).toEqual([8, 8]);
  expect(out.at(-1)).toMatchObject({ rings: 1, casts: 1, interaction: null, action: "idle", elapsed: 3 });
});

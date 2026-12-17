import { expect, test } from "bun:test";
import { checkLoop, loopContinuity } from "./loop-continuity";

function point(x: number) {
  const rgba = new Uint8Array(32 * 32 * 4);
  rgba[(32 + x) * 4 + 3] = 255;
  return rgba;
}

test("a small sprite cannot teleport at the cut even with constant pixel deltas", () => {
  const jump = [2, 3, 4, 5, 6, 7, 8].map(point);
  expect(loopContinuity(jump, 32)).toMatchObject({ jump: true, seam: 2, median: 2, travel: 6 });
  expect(() => checkLoop(jump, 32)).toThrow("last-to-first");
  expect(checkLoop([2, 3, 3, 3, 4, 3].map(point), 32)?.jump).toBe(false);
  expect(checkLoop(jump.slice(0, 3), 32)).toBeUndefined();
});

test("large color resets count even when the sprite center stays put, transparent RGB is ignored", () => {
  const frames = Array.from({ length: 12 }, (_, i) => {
    const p = new Uint8Array(32 * 32 * 4).fill(i);
    for (let j = 0; j < p.length / 4; j++) {
      p[j * 4 + 3] = j < 120 ? 255 : 0;
      if (j < 120) p.fill(j < i * 10 ? 12 : 200, j * 4, j * 4 + 3);
    }
    return p;
  });
  expect(loopContinuity(frames, 32)).toEqual({ jump: true, seam: 110, median: 10, travel: 0 });
  expect(checkLoop([...frames, ...frames.slice(1, -1).reverse()], 32)?.jump).toBe(false);
});

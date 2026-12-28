import { expect, test } from "bun:test";
import { renderSlicePreview } from "./slice-preview";

test("renders opaque slice cells from eight angles without filling empty space", () => {
  const strip = new Uint8Array(4 * 3 * 2 * 4);
  // In the second slice, a red voxel sits at x=1, y=1.
  const index = ((1 * 4 * 2 + 4 + 1) * 4);
  strip.set([220, 60, 20, 255], index);
  const result = renderSlicePreview(strip, 4, 3, 2, 64);
  expect(result.length).toBe(64 * 64 * 8 * 4);
  for (let frame = 0; frame < 8; frame++) {
    let opaque = 0, red = 0;
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
      const i = (y * 64 * 8 + frame * 64 + x) * 4;
      if (result[i + 3]) opaque++;
      if (result[i]! > 100 && result[i]! > result[i + 1]!) red++;
    }
    expect(opaque).toBeGreaterThan(0);
    expect(opaque).toBeLessThan(64 * 64 / 2);
    expect(red).toBeGreaterThan(0);
  }
});

test("rejects invalid dimensions and ignores transparent pixels", () => {
  expect(() => renderSlicePreview(new Uint8Array(3), 1, 1, 1)).toThrow();
  expect(() => renderSlicePreview(new Uint8Array(0), 129, 1, 1)).toThrow();
  expect(() => renderSlicePreview(new Uint8Array(128 * 128 * 17 * 4), 128, 128, 17)).toThrow();
  const transparent = new Uint8Array([255, 0, 0, 127]);
  expect(renderSlicePreview(transparent, 1, 1, 1, 32).some(value => value !== 0)).toBe(false);
});

test("uses depth to show the nearer voxel and changes visibility when rotating", () => {
  // Two touching voxels on the depth axis have different colors.
  const strip = new Uint8Array([220, 30, 20, 255, 20, 40, 220, 255]);
  const atlas = renderSlicePreview(strip, 1, 2, 1, 64);
  function color(frame: number) {
    const offset = (32 * 64 * 8 + frame * 64 + 32) * 4;
    return [...atlas.subarray(offset, offset + 4)];
  }
  const front = color(0), back = color(4);
  expect(front[2]!).toBeGreaterThan(front[0]!);
  expect(back[0]!).toBeGreaterThan(back[2]!);
});

test("keeps a full cubic model inside the frame in every direction", () => {
  const cube = new Uint8Array(16 * 16 * 16 * 4).fill(255);
  const atlas = renderSlicePreview(cube, 16, 16, 16, 64);
  for (let frame = 0; frame < 8; frame++) {
    for (let n = 0; n < 64; n++) for (const [x, y] of [[n, 0], [n, 63], [0, n], [63, n]]) {
      expect(atlas[(y! * 64 * 8 + frame * 64 + x!) * 4 + 3]).toBe(0);
    }
  }
});

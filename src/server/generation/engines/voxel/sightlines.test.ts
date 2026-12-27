import { expect, test } from "bun:test";
import { openingViews } from "./sightlines";

type Axis = "x" | "z" | "y";

function slab(axis: Axis, depth: number, empty: (u: number, v: number, d: number) => boolean, n = 32) {
  const data = new Uint8Array(n ** 3);
  for (let d = 0; d < depth; d++) {
    for (let v = 6; v < 25; v++) {
      for (let u = 5; u < 23; u++) {
        if (empty(u, v, d)) continue;
        const t = d + 4;
        const at = axis === "z" ? u + n * (v + n * t)
          : axis === "x" ? t + n * (v + n * u) : u + n * (t + n * v);
        data[at] = 1;
      }
    }
  }
  return data;
}
const window = (u: number, v: number) => u >= 8 && u < 11 && v >= 9 && v < 14;

test("three cardinal projections preserve hole dimensions and leave voxels unchanged", () => {
  for (const axis of ["x", "z", "y"] as const) {
    const data = slab(axis, 3, window, 48);
    const before = data.slice();
    const views = openingViews(data, 48);
    expect(views.filter(view => !view.tilted)).toEqual([{
      axis, tilted: false, area: 15, width: 3, height: 5, minU: 8, maxU: 10, minV: 9, maxV: 13,
    }]);
    const tilted = { axis, tilted: true, area: 10.5, width: 3, height: 3.5, minU: 8, maxU: 10 };
    expect(views.filter(view => view.tilted)).toEqual(axis === "y" ? [] : [
      { ...tilted, minV: 62, maxV: 68 }, { ...tilted, minV: 25, maxV: 31 },
    ]);
    expect(data).toEqual(before);
  }
});

test("both signs of each tilted axis can see a sloping tunnel hidden in straight views", () => {
  for (const axis of ["x", "z"] as const) {
    for (const reverse of [false, true]) {
      const data = slab(axis, 12, (u, v, d) => window(u, v - Math.floor((reverse ? 11 - d : d) / 2)));
      expect(openingViews(data, 32)).toEqual([{
        axis, tilted: true, area: 12, width: 3, height: 4,
        minU: 8, maxU: 10, minV: reverse ? 34 : 46, maxV: reverse ? 41 : 53,
      }]);
    }
  }
});

test("count separate 2 by 2 openings, rejecting angled slivers left by the frame thickness", () => {
  const data = slab("z", 1, (u, v) => (u === 8 || u === 9 || u === 13 || u === 14) && (v === 10 || v === 11));
  const opening = { axis: "z", tilted: false, area: 4, width: 2, height: 2, minV: 10, maxV: 11 } as const;
  expect(openingViews(data, 32)).toEqual([
    { ...opening, minU: 8, maxU: 9 }, { ...opening, minU: 13, maxU: 14 },
  ]);
});

test("a thin crack, a bent crack with a wide bounding box and an open notch do not count", () => {
  const crack = (u: number, v: number) => (u === 8 && v >= 9 && v < 16) || (u >= 8 && u < 16 && v === 15);
  expect(openingViews(slab("x", 1, crack), 32)).toEqual([]);
  expect(openingViews(slab("z", 2, (u, v) => window(u, v) || (u === 9 && v >= 14)), 32)).toEqual([]);
});

test("neither blind recesses nor painted dark material admit background", () => {
  for (const axis of ["x", "z", "y"] as const) {
    expect(openingViews(slab(axis, 5, (u, v, d) => d !== 2 && window(u, v)), 32)).toEqual([]);
    const painted = slab(axis, 2, () => false);
    for (let i = 0; i < painted.length; i++) if (painted[i] && i % 3) painted[i] = 12;
    expect(openingViews(painted, 32)).toEqual([]);
  }
});

test("empty, truncated and unsupported grids report no openings", () => {
  expect(openingViews(new Uint8Array(32 ** 3), 32)).toEqual([]);
  expect(openingViews(new Uint8Array(12), 32)).toEqual([]);
  expect(openingViews(new Uint8Array(0), Number.MAX_SAFE_INTEGER)).toEqual([]);
});

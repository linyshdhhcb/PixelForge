import { expect, test } from "bun:test";
import { VOXEL_LIMITS, type VoxelRecipe } from "@/contracts/voxel";
import { compileVoxels } from "./grid";
import { sculpt } from "./sculpt";

function model(ops: VoxelRecipe["parts"][number]["ops"], grid: 32 | 48 = 32) {
  const result = compileVoxels({ version: "voxel-recipe/1", grid, palette: ["#ffffff", "#ccdd00"], parts: [{ id: "p", ops }] });
  return { ...result, at: (x: number, y: number, z: number) => result.data[x + grid * (y + grid * z)] };
}
const origin = [0, 0, 0], end = [8, 8, 8];

test("primitives retain closed bounds and cut has no color", () => {
  expect(model(sculpt("box", origin, end, 1, undefined, 32)).occupied).toBe(729);
  expect(model(sculpt("ball", origin, [2, 2, 2], 2, undefined, 32)).occupied).toBe(19);
  expect(sculpt("cut", origin, end, 0, undefined, 32)).toEqual([{ op: "erase", min: origin, max: end }]);
});

test("frames cut through all prior paint along the requested axis", () => {
  for (const [axis, name] of ["frameX", "frameY", "frameZ"].entries()) {
    const m = model([...sculpt("box", origin, end, 1, undefined, 32), ...sculpt(name, origin, end, 2, undefined, 32)]);
    expect(m.occupied).toBe(729 - 9 * 25);
    expect(m.components).toBe(1);
    for (let i = 0; i <= 8; i++) {
      const p: [number, number, number] = [2, 2, 2];
      p[axis] = i;
      expect(m.at(...p)).toBe(0);
      p[(axis + 1) % 3] = 1;
      expect(m.at(...p)).toBe(2);
    }
  }
});

test("taper shrinks both axes in even steps, roofs keep the entire X ridge", () => {
  const taper = sculpt("taper", origin, [15, 11, 11], 1, 6, 32);
  expect(taper.map(op => op.op === "box" && op.min[1])).toEqual([0, 2, 4, 6, 8, 10]);
  expect(model(taper).at(0, 2, 0)).toBe(0);
  expect(sculpt("taper", origin, [15, 11, 11], 1, undefined, 32)).toHaveLength(4);
  for (const shape of ["taper", "arch", "gable"]) {
    expect(model(sculpt(shape, origin, [1, 0, 31], 1, undefined, 32)).occupied).toBe(64);
  }
  const arch = model(sculpt("arch", origin, [15, 8, 16], 1, undefined, 32));
  const gable = model(sculpt("gable", origin, [15, 8, 16], 1, undefined, 32));
  expect(arch.at(0, 4, 2)).toBe(1);
  expect(gable.at(0, 4, 2)).toBe(0);
  for (const m of [arch, gable]) {
    expect(m.at(15, 8, 8)).toBe(1);
    expect(m.at(15, 8, 16)).toBe(0);
    expect(m.at(0, 0, 0)).toBe(1);
    expect(m.components).toBe(1);
  }
});

test("beam endpoints are reversible, connected and bounded even at grid limits", () => {
  for (const n of [32, 48] as const) {
    const h = n - 1;
    for (const w of [1, 2, 3, n]) for (const [a, b] of [
      [origin, [h, h, h]], [[h, 0, h], [0, h, 0]], [[9, 0, h], [12, 15, 0]], [origin, origin],
    ] as [number[], number[]][]) {
      const ops = sculpt("beam", a, b, 1, w, n);
      expect(ops).toEqual(sculpt("beam", b, a, 1, w, n));
      expect(ops.length).toBeLessThanOrEqual(VOXEL_LIMITS.operations);
      const m = model(ops, n);
      expect(m.components).toBe(1);
      for (const p of [a, b]) expect(m.at(p[0]!, p[1]!, p[2]!)).toBe(1);
      if (w === 1) expect(m.occupied).toBe(1 + a.reduce((s, v, i) => s + Math.abs(v - b[i]!), 0));
    }
  }
  expect(model(sculpt("beam", [4, 0, 4], [4, 5, 4], 1, undefined, 32)).occupied).toBe(7 * 9);
});

test("reject unknown, malformed and unbounded commands without echoing data", () => {
  const bad: Parameters<typeof sculpt>[] = [
    ["private prompt", origin, end, 1, undefined, 32], ["box", end, origin, 1, undefined, 32],
    ["box", origin, end, 1, 1, 32], ["ball", origin, end, 13, undefined, 32],
    ["beam", origin, [32, 0, 0], 1, 1, 32], ["beam", origin, end, 1, Infinity, 48],
    ["beam", [-1, 0, 0], end, 1, 10, 32], ["beam", origin, end, 1, 0, 32],
    ["taper", origin, end, 1, 10, 32], ["taper", origin, end, 1, 1.5, 32],
    ["frameY", origin, end, 2, 5, 32], ["frameZ", origin, end, 0, undefined, 32],
    ["cut", origin, end, 2, undefined, 32], ["box", [0, 0], end, 1, undefined, 32],
    ["arch", Array(3), end, 1, undefined, 32], ["gable", origin, end, 1, undefined, 4096],
  ];
  for (const input of bad) expect(() => sculpt(...input)).toThrow("Invalid voxel shape");
});

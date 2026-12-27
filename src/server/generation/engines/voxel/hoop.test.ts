import { expect, test } from "bun:test";
import { compileVoxels } from "./grid";
import { hoop } from "./hoop";
import { openingViews } from "./sightlines";

const body = { op: "box" as const, min: [8, 0, 10], max: [23, 20, 20], c: 1 };
function model(base = body, ops: ReturnType<typeof hoop>["ops"] = []) {
  return compileVoxels({ version: "voxel-recipe/1", grid: 32, palette: ["#343434", "#ffc812"],
    parts: [{ id: "shape", ops: [base, ...ops] }] });
}

test("all mounts are attached, stepped, front-visible and use two depth slices", () => {
  const { data } = model();
  for (const side of ["loopLeft", "loopRight", "loopTop"] as const) {
    const result = hoop(side, [7, 5, 15], [24, 22, 16], 2, 2, data, 32);
    const { ops, min, max } = result;
    const m = model(body, ops);
    expect(m.components).toBe(1);
    expect(max[2]! - min[2]!).toBe(1);
    expect(ops.every(op => op.op === "box")).toBe(true);
    expect(openingViews(m.data, 32).some(h => h.axis === "z" && h.tilted && h.width >= 2)).toBe(true);
    expect(m.data.every((v, i) => !data[i] || data[i] === v)).toBe(true);
    const x = side === "loopRight" ? max[0]! : min[0]!;
    expect(m.data[x + 32 * (max[1]! + 32 * min[2]!)]).toBe(0);
    for (const i of [0, 1, 2]) {
      const boxes = ops.filter(op => op.op === "box");
      expect(Math.min(...boxes.map(op => op.min[i]!))).toBe(min[i]!);
      expect(Math.max(...boxes.map(op => op.max[i]!))).toBe(max[i]!);
    }
  }
  expect(data).toEqual(model().data);
});

test("shrink to fit a narrow margin and track an off-center support at a grid edge", () => {
  const thin = { ...body, min: [5, 0, 31], max: [26, 17, 31] };
  const { data } = model(thin);
  const { min, max, ops } = hoop("loopLeft", [0, 3, 0], [9, 19, 1], 2, 4, data, 32);
  expect(min).toEqual([0, 3, 30]);
  expect(max).toEqual([4, 19, 31]);
  const m = model(thin, ops);
  expect(m.components).toBe(1);
  expect(openingViews(m.data, 32).some(h => h.axis === "z" && h.width >= 3)).toBe(true);
});

test("reject missing support, bad input and no margin without altering the source", () => {
  const data = model().data;
  expect(() => hoop("loopLeft", [2, 26, 0], [8, 31, 1], 2, 1, data, 32)).toThrow("supporting body");
  expect(() => hoop("loopLeft", [0, 0, 0], [2, 9, 0], 2, 1, data, 32)).toThrow("Leave at least");
  expect(() => hoop("loopRight", [0, 0, 0], [9, 9, 32], 2, 1, data, 32)).toThrow("ordered");
  expect(() => hoop("loopTop", [0, 0, 0], [9, 9, 0], 2, NaN, data, 32)).toThrow("ordered");
  expect(data).toEqual(model().data);
});

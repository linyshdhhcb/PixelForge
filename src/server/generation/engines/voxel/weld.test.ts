import { expect, test } from "bun:test";
import type { VoxelRecipe } from "@/contracts/voxel";
import { compileVoxels } from "./grid";
import { weld } from "./weld";

type Ops = VoxelRecipe["parts"][number]["ops"];
function cell(x: number, y = 0, z = 0, c = 1) {
  return { op: "box" as const, min: [x, y, z], max: [x, y, z], c };
}
function model(ops: Ops, grid: 32 | 48 = 32) {
  return compileVoxels({ version: "voxel-recipe/1", grid, palette: ["#ffffff", "#ccdd00"], parts: [{ id: "m", ops }] });
}

test("weld is opt-in, material-preserving and leaves even Buffer-backed data untouched", () => {
  const base = [cell(0), cell(3, 0, 0, 2)];
  const { data } = model(base);
  const buffer = Buffer.from(data);
  expect(weld(buffer, 32, 0)).toEqual([]);
  expect(weld(buffer, 32, 1)).toEqual([]);
  const ops = weld(buffer, 32, 2);
  expect(ops).toEqual([cell(1), cell(2, 0, 0, 2)]);
  expect(model([...base, ...ops]).components).toBe(1);
  expect([...buffer]).toEqual([...data]);
});

test("nearest path wins, including bends, with fresh components after every join", () => {
  const base = [cell(0), cell(3), cell(5)];
  expect(weld(model(base).data, 32, 2)).toEqual([cell(4), cell(1), cell(2)]);
  for (const grid of [32, 48] as const) {
    for (const [x, y, z] of [[1, 1, 1], [2, 1, 0], [0, 1, 1], [1, 0, 1]] as const) {
      const pair = [cell(0), cell(x, y, z)];
      const ops = weld(model(pair, grid).data, grid, 2);
      expect(ops.length).toBe(x + y + z - 1);
      const result = model([...pair, ...ops], grid);
      expect(result.components).toBe(1);
      expect(weld(result.data, grid, 2)).toEqual([]);
    }
  }
});

test("do not close a connected slot, duplicate a parallel join, or wrap around the grid", () => {
  const bars = [{ ...cell(1), max: [1, 8, 0] }, { ...cell(3), max: [3, 8, 0] }];
  expect(weld(model(bars).data, 32, 2)).toEqual([cell(2)]);
  expect(weld(model([...bars, cell(2), cell(25)]).data, 32, 2)).toEqual([]);
  expect(weld(model([cell(31), cell(1, 1)]).data, 32, 2)).toEqual([]);
  expect(weld(model([cell(31, 31), cell(0, 0, 1)]).data, 32, 2)).toEqual([]);
});

test("cap additions at twelve cells and never draw half a bridge", () => {
  const base = Array.from({ length: 12 }, (_, i) => cell(2 * i));
  const partial = [...base, cell(25)];
  const ops = weld(model(partial).data, 32, 2);
  expect(ops).toHaveLength(11);
  expect(model([...partial, ...ops]).components).toBe(2);
  const many = Array.from({ length: 16 }, (_, i) => cell(2 * i));
  expect(weld(model(many).data, 32, 2)).toHaveLength(12);
});

test("invalid dimensions, color indices and gaps fail before work", () => {
  const data = new Uint8Array(32 ** 3);
  for (const n of [3, -1, 1.1, NaN, Infinity]) expect(() => weld(data, 32, n)).toThrow("Invalid voxel weld");
  expect(() => weld(data, 64, 1)).toThrow("Invalid voxel weld");
  expect(() => weld(data, 48, 1)).toThrow("Invalid voxel weld");
  data[0] = 13;
  expect(() => weld(data, 32, 1)).toThrow("Invalid voxel weld");
});

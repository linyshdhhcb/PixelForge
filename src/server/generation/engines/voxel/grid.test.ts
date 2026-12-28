import { expect, test } from "bun:test";
import { z } from "zod";
import { VoxelDraft, VoxelRecipe } from "@/contracts/voxel";
import { DomainFailure } from "../../../errors";
import { compileVoxels } from "./grid";

type Ops = VoxelRecipe["parts"][number]["ops"];
const box = { op: "box" as const, min: [12, 0, 12], max: [19, 3, 19], c: 1 };
const cap = { op: "box" as const, min: [13, 4, 13], max: [18, 4, 18], c: 2 };
function recipe(ops: Ops = [box, cap], grid: 32 | 48 = 32): VoxelRecipe {
  return { version: "voxel-recipe/1", grid, palette: ["#754039", "#ffbd52"], parts: [{ id: "base", ops }] };
}
function rejected(input: unknown) {
  try {
    compileVoxels(input as VoxelRecipe);
  } catch (error) {
    if (!(error instanceof DomainFailure)) throw error;
    expect(error.code).toBe("validation_failed");
    return error.details;
  }
  throw new Error("Expected an invalid recipe");
}

test("agent owns only named parts and cannot override grid, palette or version", () => {
  const schema = z.toJSONSchema(VoxelDraft, { io: "input" });
  expect(Object.keys(schema.properties!)).toEqual(["parts"]);
  expect(schema.additionalProperties).toBe(false);
  expect(VoxelDraft.safeParse(recipe()).success).toBe(false);
  expect(VoxelDraft.safeParse({ parts: recipe().parts }).success).toBe(true);
  expect(rejected({ ...recipe(), version: "voxel-recipe/2" })).toEqual({ reason: "voxel_recipe_version" });
  expect(rejected({ ...recipe(), grid: 128 })).toEqual({ reason: "voxel_schema" });
  expect(rejected({ ...recipe(), palette: ["#ffffff"] })).toEqual({ reason: "voxel_schema" });
});

test("closed boxes count both endpoints and later paint or erase wins", () => {
  const model = compileVoxels(recipe());
  expect(model).toMatchObject({ occupied: 292, components: 1, expanded: 2, scanned: 292 });
  expect(model.data[19 + 32 * (3 + 32 * 19)]).toBe(1);
  expect(model.data[18 + 32 * (4 + 32 * 18)]).toBe(2);
  const hole = { op: "erase" as const, min: [13, 0, 13], max: [13, 4, 13] };
  const next = compileVoxels(recipe([box, cap, hole, { ...box, c: 2 }]));
  expect(next.occupied).toBe(291);
  expect(next.data[13 + 32 * (4 + 32 * 13)]).toBe(0);
  expect(next.data[13 + 32 * (3 + 32 * 13)]).toBe(2);
  expect(compileVoxels(recipe()).data).toEqual(model.data);
});

test("ellipsoids sample cell centres with the same coverage after a mirror", () => {
  const ball = { op: "ellipsoid" as const, min: [0, 0, 0], max: [2, 2, 2], c: 1 };
  const { occupied, components, data } = compileVoxels(recipe([{ op: "mirror", shape: ball, axis: "x" }], 48));
  expect(occupied).toBe(38); // 3 cubed minus the eight corners per ball
  expect(components).toBe(2);
  expect(data[0]).toBe(0);
  expect(data[47]).toBe(0);
  expect(data[46 + 48]).toBe(1);
});

test("signed repeats include the original and the last grid column never wraps around", () => {
  const end = { ...box, min: [31, 0, 0], max: [31, 0, 0] };
  const result = compileVoxels(recipe([
    { op: "repeat", count: 3, step: [-1, 0, 0], shape: end },
    { ...box, min: [0, 1, 0], max: [0, 1, 0] },
  ]));
  expect(result).toMatchObject({ occupied: 4, components: 2, expanded: 4, scanned: 4 });
  expect([...result.data.slice(28, 34)]).toEqual([0, 1, 1, 1, 1, 0]);
});

test("reject malformed or nested operations without reflecting invalid data", () => {
  const secret = "private-test-value";
  for (const op of [
    { ...box, c: 0 }, { ...box, min: [0, -1, 0] }, { ...box, max: [1.5, 2, 1] },
    { ...box, max: [0, 0] }, { ...box, note: secret }, { op: secret },
    { op: "mirror", axis: "y", shape: { op: "mirror", axis: "z", shape: box } },
    { op: "repeat", count: 33, step: [1, 0, 0], shape: box },
    { op: "erase", min: box.min, max: box.max, c: 1 },
  ]) {
    const details = rejected({ ...recipe(), parts: [{ id: "shape", ops: [op] }] });
    expect(details).toEqual({ reason: "voxel_schema", partIndex: 0, operationIndex: 0 });
  }
});

test("invalid spatial and material references are rejected with precise indices", () => {
  for (const op of [
    { ...box, min: [20, 0, 0] },
    { ...box, max: [32, 0, 14] },
    { op: "repeat" as const, count: 2, step: [-13, 0, 0], shape: box },
    { op: "repeat" as const, count: 3, step: [0, 0, 7], shape: box },
  ]) expect(rejected(recipe([box, op]))).toEqual({ reason: "voxel_bounds", partIndex: 0, operationIndex: 1 });
  expect(rejected(recipe([{ ...box, c: 3 }]))).toEqual({ reason: "voxel_color", partIndex: 0, operationIndex: 0 });
  expect(rejected({ ...recipe(), parts: [...recipe().parts, ...recipe().parts] })).toEqual({ reason: "voxel_duplicate_part", partIndex: 1 });
  expect(rejected(recipe([cap]))).toEqual({ reason: "voxel_not_grounded" });
  expect(rejected(recipe([box, { op: "erase", min: box.min, max: box.max }]))).toEqual({ reason: "voxel_empty" });
});

test("budget counts original operations globally and scans every expanded bounding box", () => {
  const tooMany = { ...recipe(), parts: [{ id: "a", ops: Array(128).fill(box) }, { id: "b", ops: [box] }] };
  expect(rejected(tooMany)).toEqual({ reason: "voxel_operation_limit", partIndex: 1, operationIndex: 0 });
  const full = { ...box, min: [0, 0, 0], max: [47, 47, 47] };
  expect(rejected(recipe(Array(37).fill(full), 48))).toEqual({ reason: "voxel_scan_limit", partIndex: 0, operationIndex: 36 });
  const repeat = { op: "repeat" as const, count: 32, step: [0, 0, 0], shape: box };
  expect(compileVoxels(recipe(Array(128).fill(repeat)))).toMatchObject({ expanded: 4096, occupied: 256 });
});

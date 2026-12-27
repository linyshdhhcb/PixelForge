import { expect, test } from "bun:test";
import { meshVoxels } from "./mesh";

const palette = ["#ff0000", "#00ff00"];

test("a solid block merges to six hard faces, a sealed void adds six inward-facing walls", async () => {
  const data = new Uint8Array(48 ** 3).fill(1);
  const solid = await meshVoxels(48, palette, data);
  expect(solid.indices.length).toBe(36);
  expect(solid.positions.length).toBe(24 * 3);
  expect(solid.normals.length).toBe(24 * 3);
  expect(solid.colors.length).toBe(24 * 3);
  for (let z = 1; z < 47; z++) {
    for (let y = 1; y < 47; y++) {
      const row = 48 * (y + 48 * z);
      data.fill(0, row + 1, row + 47);
    }
  }
  const shell = await meshVoxels(48, palette, data);
  expect(shell.indices.length).toBe(72);
  expect(shell.positions.length).toBe(48 * 3);
});

test("shared faces disappear across colours, coplanar faces retain their colour boundaries", async () => {
  const data = new Uint8Array(32 ** 3);
  data[0] = data[1] = 1;
  expect((await meshVoxels(32, palette, data)).indices.length).toBe(36);
  data[1] = 2;
  const { positions, normals, colors, indices } = await meshVoxels(32, palette, data);
  expect(indices.length).toBe(60);
  const faces: string[] = [];
  for (let i = 0; i < positions.length; i += 12) {
    const normal = normals.subarray(i, i + 3);
    const color = colors.subarray(i, i + 3);
    faces.push(`${normal}:${color}`);
    if (normal[0]) expect(positions[i]).not.toBe(-15 / 16);
  }
  const shared = ["0,0,1", "0,0,-1", "0,1,0", "0,-1,0"];
  expect(faces.sort()).toEqual([
    ...[...shared, "-1,0,0"].map(n => n + ":1,0,0"),
    ...[...shared, "1,0,0"].map(n => n + ":0,1,0"),
  ].sort());
});

test("15,000 distinct quads fit Uint16 indices, an additional isolated cell fails without truncation", async () => {
  const data = new Uint8Array(32 ** 3);
  const cell = (i: number) => 2 * (i % 16) + 64 * (Math.floor(i / 16) % 16) + 2048 * Math.floor(i / 256);
  for (let i = 0; i < 2500; i++) data[cell(i)] = 1;
  const mesh = await meshVoxels(32, palette, data);
  expect(mesh.indices).toBeInstanceOf(Uint16Array);
  expect(mesh.indices.length / 3).toBe(30_000);
  expect(mesh.positions.length / 3).toBe(60_000);
  expect(mesh.indices.reduce((a, b) => Math.max(a, b))).toBe(59_999);
  data[cell(2500)] = 1;
  await expect(meshVoxels(32, palette, data)).rejects.toMatchObject({ details: { reason: "voxel_quad_limit" } });
});

import { expect, test } from "bun:test";
import { surfaceProof } from "./surface-proof";
test("contact evidence matches visible ownership and excludes wrap across rows", () => {
  const pixels = new Uint8Array(4 * 4 * 4);
  const owner = new Int8Array([0, 0, 1, 1, 0, 0, 1, 1, -1, -1, -1, -1, 2, 2, 2, 2]);
  const parts = [
    { id: "a", material: "one" },
    { id: "b", material: "two" },
    { id: "c", material: "third" },
  ];
  const equal = surfaceProof(pixels, 4, owner, parts);
  expect(equal.contacts).toEqual([["a", "b"]]);
  expect(equal.read[0]?.span).toEqual([2, 2]);
  owner.forEach((layer, i) => {
    if (layer === 1) pixels[4 * i] = 180;
  });
  expect(surfaceProof(pixels, 4, owner, parts).contacts).toEqual([]);
});

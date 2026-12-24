import { expect, test } from "bun:test";
import { rasterImage } from "@/server/generation/engines/pixelbolt/pixelbolt";
import { rasterIR } from "./asset-ir";

test("portable raster describes real PNG bytes without embedding them", () => {
  const result = rasterImage(Uint8Array.of(255,0,0,255, 0,0,0,0, 0,0,255,255, 0,0,0,0), 2, 2);
  const hash = new Bun.CryptoHasher("sha256").update(result.png).digest("hex");
  const ir = rasterIR(result, hash);
  expect(JSON.parse(JSON.stringify(ir))).toEqual({ version: "raster/1", sha256: hash, width: 2, height: 2, pivot: [1,1] });
  expect(rasterIR({ ...result, preview: { kind: "layers", frames: [{ name: "roads", rect: [2,0,2,2] }] } },
    hash, { width: 4, height: 2, sha256: hash }).layers?.width).toBe(4);
  expect(() => rasterIR({ ...result, width: 0 }, hash)).toThrow();
  expect(() => rasterIR({ ...result, preview: { kind: "animation", frames: [{ name: "bad", rect: [1,1,2,1] }] } }, hash)).toThrow();
});

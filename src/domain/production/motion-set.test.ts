import { expect, test } from "bun:test";
import { compileMotion, facing, sampleMotion } from "./motion-set";
import { xiantianMotion } from "../../../scripts/xiantian-motion";
import { rasterIR } from "@/contracts/asset-ir";

test("real four-way strips keep their own stance and foot at rest", async () => {
  const { motion, sheets } = await xiantianMotion();
  expect(motion.clips).toHaveLength(8);
  for (const clip of motion.clips) {
    expect(sheets[clip.sha256]).toStartWith("data:image/png");
    if (clip.action === "walk") {
      expect(sampleMotion(clip, 125).x).toBe(32);
      expect(sampleMotion(clip, 500).x).toBe(0);
      expect(sampleMotion({ ...clip, playback: "once" }, 500).x).toBe(96);
    }
  }
});
test("screen headings and invalid clips", () => {
  expect([[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1],[1,-1]].map(([x,y]) =>
    facing(x!,y!,"N",8))).toEqual(["E","SE","S","SW","W","NW","N","NE"]);
  expect(facing(0,0,"W",4)).toBe("W");
  expect(facing(1,1,"S",4)).toBe("S");
  const raster = rasterIR({ width: 2,height: 2,pivot: [1,1],preview: { kind: "animation",
    frames: [{ name: "one", rect: [0,0,2,2], durationMs: 50 }] } }, "a".repeat(64));
  const input = { action: "cast", direction: "N" as const, raster };
  expect(() => compileMotion([input,input])).toThrow("duplicate");
  expect(() => compileMotion([{ ...input, raster: { ...raster, preview: undefined } }])).toThrow("Missing");
});

import {movement} from "./motion-set";
test("opposite keys cancel without fabricating missing views",()=>{
  expect(movement(new Set(["a","d","w"]))).toEqual({dx:0,dy:-1,length:1});
  expect(facing(0,0,"NW",8)).toBe("NW");
});

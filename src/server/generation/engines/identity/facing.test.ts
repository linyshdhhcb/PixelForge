import { expect, test } from "bun:test";
import { compareParts, measurePart } from "./facing";
import type {Feature} from "./contract";

const feature={role:"garment",part:"cloak"} as Feature;
function swatch(width:number,height:number,mirror=false){
  const pixels=Buffer.alloc(64*64*4);
  pixels[0]=99;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++)
    pixels.writeUInt32BE(x===0?0xffcc00ff:0x4477ffff,(64*y+(mirror?63-x:x))*4);
  return measurePart(feature,pixels);
}
test("ignore hidden RGB and mirroring, report body proportion changes and skip hidden parts",()=>{
  const base=swatch(8,20);
  expect(compareParts([base],[swatch(8,20,true)])[0]!.flags).toEqual([]);
  expect(compareParts([base],[swatch(8,10)])[0]!.flags).toEqual(["height"]);
  expect(compareParts([base],[])).toEqual([]);
  expect(base.area).toBe(160);
});
test("rotating a blade preserves length",()=>{
  const blade={...swatch(2,20),role:"gear" as const};
  expect(compareParts([blade],[{...blade,width:20,height:2}])[0]!.flags).toEqual([]);
});

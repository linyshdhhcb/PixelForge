import {test,expect} from "bun:test";
import {partDrift,tileEdges} from "@/server/generation/engines/review/series";

test("explicit part locks distinguish three drifts from unlocked material variation",()=>{
  const src=Buffer.alloc(256);
  for(let x=1;x<=6;x++)for(let y=1;y<=6;y++)src.writeUInt32BE(0x123456ff,4*(x+y*8));
  const recolored=Buffer.from(src), shortened=Buffer.from(src), chipped=Buffer.from(src);
  recolored[40]=222;
  shortened.fill(0,32,64);
  chipped.writeUInt32BE(0,40);
  expect(partDrift(src,recolored,8,["palette","extent","edge"])).toEqual(["palette"]);
  expect(partDrift(src,shortened,8,["extent"])).toEqual(["extent"]);
  expect(partDrift(src,chipped,8,["edge","extent"])).toEqual(["edge"]);
  expect(partDrift(src,recolored,8,["extent","edge"])).toEqual([]);
  expect(partDrift(src,shortened,8,[])).toEqual([]);
  expect(()=>partDrift(src,src,7,[])).toThrow();
});
test("all legal pairs checked and corrupt joins localized on both axes",()=>{
  const atlas=Buffer.alloc(64*16);
  expect(tileEdges(atlas,4)).toEqual({checked:128,issues:[]});
  atlas[4*(16+3)]=255;
  atlas[4*(16*3+2)]=255;
  const {issues}=tileEdges(atlas,4);
  expect(issues).toHaveLength(8);
  expect(issues.every(e=>e.a===0 && e.pixel===(e.axis==="x"?1:2))).toBe(true);
  expect(()=>tileEdges(atlas,3)).toThrow();
});
import {expect,test} from "bun:test";
import {continuity} from "@/server/generation/engines/animation/continuity";
import {replaceRejected} from "@/server/generation/engines/identity/repair";
import {digest} from "./probe";

function pose(x=8,y=10,side=1){
  const d=new Uint8Array(16*16*4);
  for(let i=-2;i<=2;i++)for(let j=-4;j<=0;j++)d.set([1,2,3,255],4*(x+i+16*(y+j)));
  d.set([255,0,0,255],4*(x+side*4+16*(y-2)));
  return d;
}
const base={floor:10,planted:[0,2],playback:"loop",side:{rgb:0xff0000,sign:1}} as const;
test("contact masks, turn and terminal gesture respect intentionally free motion",()=>{
  for(const [middle,last,turning,playback] of [
    [pose(8,6),pose(),false,"loop"],[pose(8,10,-1),pose(8,10,-1),true,"loop"],[pose(),pose(4),false,"once"]
  ] as const) expect(continuity([pose(),middle,last],16,{...base,turning,playback,planted:[0,2]}).warnings).toEqual([]);
  expect(continuity([pose(),pose(8,6,-1),pose(),pose(),pose(),pose(),pose(4)],16,{...base,planted:[1]}).warnings).toEqual([
    {kind:"support",at:1},{kind:"side",at:1},{kind:"seam",at:6,next:0}
  ]);
});
test("invalid timelines fail locally, blank poses do not manufacture contact evidence",()=>{
  for(const planted of [[-1],[3]])expect(()=>continuity([pose(),pose()],16,{...base,planted})).toThrow();
  expect(()=>continuity([pose(),new Uint8Array()],16,{...base,planted:[]})).toThrow();
  expect(continuity([pose(),new Uint8Array(1024)],16,{...base,planted:[1]}).samples[1]).toBeNull();
});
test("direction edit keeps all other pixels byte-identical",()=>{
  const bank=["N","S","E","W"].map((direction,i)=>({direction,rgba:pose(6+i)}));
  const hashes=bank.map(t=>digest(t.rgba));
  const next=replaceRejected(bank,["S"],[{direction:"S",rgba:pose(9,7)}]);
  expect(next.map((t,i)=>digest(t.rgba)===hashes[i])).toEqual([true,false,true,true]);
  expect(()=>replaceRejected(bank,["W"],[bank[0]!])).toThrow();
});
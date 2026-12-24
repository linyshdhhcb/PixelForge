import {test,expect} from "bun:test";
import sharp from "sharp";
import {inspectActorFrames} from "./delivery-integrity";
import {slotCacheKey} from "./production-cache";
import type {PlanSlot} from "@/contracts/asset-plan";
import type {Graphic} from "@/contracts/asset-ir";

const slot={id:"walk",digest:"same",spec:{profile:"character",form:"clip"}} as PlanSlot;
const effect={...slot,spec:{...slot.spec,profile:"effect" as const}};
const preview={kind:"animation",playback:"loop",frames:[0,1].map(x=>({name:String(x),rect:[x,0,1,1],durationMs:100}))} as Graphic["preview"];
async function png(a:number){
  return sharp(Buffer.from([1,2,3,255,1,2,3,a]),{raw:{channels:4,width:2,height:1}}).png().toBuffer();
}
test("actor quality identifies empty cell without penalizing fade effects",async()=>{
  const image={png:await png(0),preview};
  await expect(inspectActorFrames(slot,image)).rejects.toMatchObject({details:{frameIndexes:[1],reason:"empty_actor_frame"}});
  expect(await inspectActorFrames(effect,image)).toBeUndefined();
  expect((await inspectActorFrames(slot,{png:await png(255),preview}))?.frozen).toBe(true);
});
test("frame policy isolates only actor clip cache keys",()=>{
  const run={planner:{fingerprint:"agent"},locale:"en"} as Parameters<typeof slotCacheKey>[1];
  expect(slotCacheKey(slot,run)).not.toBe(slotCacheKey(effect,run));
  expect(slotCacheKey(effect,run)).toBe(slotCacheKey({...effect,spec:{...effect.spec,form:"still"}},run));
});

import {expect,test} from "bun:test";
import {AssetRequest,type AssetSpec} from "@/contracts/asset-plan";
import {singleEffectTimeline} from "@/domain/production/compile-plan";
import {checkEffectFinish,effectInstruction} from "./effect-finish";
test("explicit dissolution in a standalone one-shot includes the end, never forces a held impact or shared stage to fade",()=>{
 const timeline=(description:string,production="hit-effect")=>singleEffectTimeline(AssetRequest.parse({name:"ink",key:"ink",description,profile:"effect",production}));
 const spec={effectTimeline:timeline("ink drops fade away")} as AssetSpec;
 expect(effectInstruction(spec)).toContain("ONLY clip");
 const frames=(...values:number[])=>values.map(n=>new Uint8Array(400).fill(255,0,n*4));
 expect(()=>checkEffectFinish(spec,frames(15,100,90,64))).toThrow();
 expect(()=>checkEffectFinish(spec,frames(15,100,90,0))).toThrow();
 expect(()=>checkEffectFinish(spec,frames(15,100,36,5))).not.toThrow();
 expect(timeline("碎片散去")?.end).toBe("dissolve");
 expect(timeline("不要消散，定格")?.end).toBe("hold");
 expect(timeline("消散","skill-effect")).toBeUndefined();
 expect(timeline("fade away","particle-effect")).toBeUndefined();
 expect(()=>checkEffectFinish({...spec,effectTimeline:undefined},frames(8,70,100))).not.toThrow();
});
test("explicit build-up and transparent endpoint use rendered area and frame timing",()=>{
 const spec={description:"蓄势，末帧透明",effectTimeline:{version:"one-shot/1",end:"dissolve"}} as AssetSpec;
 const frame=(n:number)=>new Uint8Array(160).fill(255,0,n*4);
 const frames=[5,40,10,0].map(frame);
 expect(checkEffectFinish(spec,frames,[50,80,40,30])).toMatchObject({peakMs:50,durationMs:200,transparentEnd:true});
 expect(()=>checkEffectFinish(spec,frames,[50])).toThrow();
 expect(()=>checkEffectFinish(spec,[40,20,10,0].map(frame))).toThrow();
 expect(()=>checkEffectFinish(spec,[5,40,10,1].map(frame))).toThrow();
});

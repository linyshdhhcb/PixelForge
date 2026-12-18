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

import type { AssetSpec } from "@/contracts/asset-plan";
import { DomainFailure } from "../../../errors";

export function effectInstruction(spec:AssetSpec){
 const line=spec.effectTimeline;
 if(!line)return "";
 return "This stage is the ONLY clip of a complete one-shot effect. Draw the full life from onset through peak and follow-through. No later phase will complete it. "+
 (line.end==="dissolve"?"The subject must visibly disperse and disappear. Reserve time after the peak for thinning, disconnected fragments, a few final residual flecks and a transparent endpoint. Remove the main solid silhouette before the last frame. Each pose resets, so hide every remaining part explicitly.":line.end==="hold"?"Honor the requested held ending.":"Resolve the final pose as requested.");
}
// Artwork may legitimately leave sparks. Check visible ink rather than a fixed
// number of frames, a hard duration, or a category-specific shape.
export function checkEffectFinish(spec:AssetSpec,pixels:Uint8Array[]){
 if(spec.effectTimeline?.end!=="dissolve")return;
 const areas=pixels.map(frame=>{
   let value=0;
   for(let i=3;i<frame.byteLength;i+=4)value+=frame[i]!;
   return value/255;
 });
 const peak=Math.max(...areas),last=areas.at(-1)??0;
 const abrupt=areas.length>=4&&areas.at(-2)!>peak*.55;
 if(last>Math.max(1,peak*.12)||abrupt)
   throw new DomainFailure("validation_failed",
     "A large visible shape survives the requested dissolution. Peak area "+Math.round(peak)+", last two areas "+areas.slice(-2).map(Math.round).join(", ")+". Break up the silhouette after the peak, reduce the penultimate area below half, and end with tiny residue or full transparency. Keep the earlier action.",
     {reason:"effect_end_incomplete"});
}

import type { AssetSpec } from "@/contracts/asset-plan";
import { DomainFailure } from "../../../errors";

export function effectInstruction(spec:AssetSpec){
 const line=spec.effectTimeline;
 if(!line)return "";
 return "This stage is the ONLY clip of a complete one-shot effect. Draw the full life from onset through peak and follow-through. For a build-up begin small, expand into the brightest impact, then shrink into scattered fragments. When explicitly asked for a transparent last frame it must have zero visible pixels. No later phase will complete it. "+
 (line.end==="dissolve"?"The subject must visibly disperse and disappear. Reserve time after the peak for thinning, disconnected fragments, a few final residual flecks and a transparent endpoint. Remove the main solid silhouette before the last frame. Each pose resets, so hide every remaining part explicitly.":line.end==="hold"?"Honor the requested held ending.":"Resolve the final pose as requested.");
}
// Artwork may legitimately leave sparks. Check visible ink rather than a fixed
// number of frames, a hard duration, or a category-specific shape.
export function checkEffectFinish(spec:AssetSpec,pixels:Uint8Array[],durations?:number[]){
 if(!spec.effectTimeline)return;
 const areas=pixels.map(frame=>{
   let value=0;
   for(let i=3;i<frame.byteLength;i+=4)value+=frame[i]!;
   return value/255;
 });
 const peak=Math.max(...areas),last=areas.at(-1)??0;
 if(durations&&(durations.length!==areas.length||durations.some(n=>!Number.isFinite(n)||n<=0)))
   throw new DomainFailure("validation_failed","Invalid effect frame durations.");
 const index=areas.indexOf(peak);
 const envelope={areas,peakFrame:index,peakMs:durations?.slice(0,index).reduce((a,b)=>a+b,0),
   durationMs:durations?.reduce((a,b)=>a+b,0),transparentEnd:last===0,end:spec.effectTimeline.end};
 if(spec.effectTimeline.end!=="dissolve")return envelope;
 if(/蓄势|蓄力|build[- ]?up/i.test(spec.description??"")&&(index<=0||index>=areas.length-1))
   throw new DomainFailure("validation_failed","The build-up needs a visible interior peak before dispersion.");
 if(/透明(?:结尾|收尾|末帧)|末帧(?:完全)?透明|end transparent/i.test(spec.description??"")&&last!==0)
   throw new DomainFailure("validation_failed","Hide every part on the requested transparent endpoint.");
 const abrupt=areas.length>=4&&areas.at(-2)!>peak*.55;
 if(last>Math.max(1,peak*.12)||abrupt)
   throw new DomainFailure("validation_failed",
     "A large visible shape survives the requested dissolution. Peak area "+Math.round(peak)+", last two areas "+areas.slice(-2).map(Math.round).join(", ")+". Break up the silhouette after the peak, reduce the penultimate area below half, and end with tiny residue or full transparency. Keep the earlier action.",
     {reason:"effect_end_incomplete"});
 return envelope;
}

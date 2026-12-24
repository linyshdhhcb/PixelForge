import {expect,test} from "bun:test";
import {shadingEvidence} from "./style-inspection";

test("local value ramps give directional evidence and skip hidden pixels",()=>{
 const data=Array.from({length:16},()=>[0,40,80,120].flatMap(c=>[c,c,c,255])).flat();
 const image={width:4,height:16,channels:4,data};
 expect(shadingEvidence(image,"E").lightAgreement).toBe(1);
 expect(shadingEvidence(image,"W").lightAgreement).toBe(0);
 expect(shadingEvidence(image,"N").lightAgreement).toBeNull();
 expect(shadingEvidence({...image,data:data.map(()=>0)},"E").darkEdgeRatio).toBeNull();
});

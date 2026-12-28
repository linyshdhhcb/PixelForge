import { expect, test } from "bun:test";
import type { SharedPart } from "@/contracts/voxel";
import { checkClearance } from "./clearance";
import { projectParts } from "./part-grid";

const part=(shape:SharedPart["shape"],bounds:number[]):SharedPart=>({shape,bounds,name:shape,color:1});
for(const n of [32,48] as const) {
  const check=(subject:string,layers:SharedPart[])=>{
    const {data}=projectParts(layers,n,2);
    return checkClearance(subject,layers,data,n);
  };
  test("require real negative space before surface paint at "+n,()=>{
    const base=part("box",[6,0,5,25,25,26]);
    const area=[12,20,0,18,27,31];
    expect(check("battlements",[base,part("front",area)])).toContain("sky gap");
    expect(check("battlements",[base,part("cut",area),part("front",area)])).toBeUndefined();
    expect(check("solid",[base])).toBeUndefined();
    const handle=part("handle",[9,25,12,22,31,16]);
    expect(check("raised handle",[base,handle])).toBeUndefined();
    expect(check("raised handle",[base,handle,part("box",[10,26,12,21,31,16])])).toContain("clear space");
    const bowl=part("bowl",[3,0,3,28,25,28]);
    expect(check("open top",[bowl])).toBeUndefined();
    expect(check("open top",[bowl,part("round",[4,20,4,27,24,27])])).toContain("filled");
  });
}

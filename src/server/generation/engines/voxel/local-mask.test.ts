import { test, expect } from "bun:test";
import { SharedPart } from "@/contracts/voxel";
import { projectParts } from "./part-grid";
import { visibility } from "./shared-parts";

const base:SharedPart={name:"wall",shape:"box",bounds:[0,0,0,2,2,0],color:1};
const frame:SharedPart={...base,name:"frame",shape:"front",target:1,color:2,mask:["###","#.#","###"]};

test("masked frames preserve opening and solid identity under multiple paint layers",()=>{
  for(const n of [32,48] as const){
    const {data,solid,owner}=projectParts([base,frame,{...frame,color:3}],n,3);
    expect(data[(n===32 ? 1 : 2)*(n+1)]).toBe(1);
    const front=n===48 ? n*n : 0;
    expect(data[front]).toBe(3);
    expect(solid[0]).toBe(1);
    expect(owner[front]).toBe(3);
  }
});

test("target masks neither paint an occluder nor pass through it",()=>{
  const post:SharedPart={...base,bounds:[0,0,1,0,2,1]};
  const parts=[base,post,frame];
  const {data,hits}=projectParts(parts,32,2);
  expect(hits[2]).toBe(5);
  expect(data[0]).toBe(1);
  expect(data[1024]).toBe(1);
  expect(visibility(parts,32,2)[2]).toHaveLength(8);
});

test("slices preserve holes through repeated layers and reject invalid masks or targets",()=>{
  const hollow={...base,bounds:[0,0,0,2,2,2],mask:frame.mask};
  const g=projectParts([hollow],32,2);
  expect(g.data.filter(Boolean)).toHaveLength(24);
  for(const part of [{...frame,target:2},{...base,target:1},{...frame,mask:["#"]},{...frame,shape:"beam" as const}])
    expect(()=>projectParts([base,part],32,2)).toThrow();
  expect(SharedPart.safeParse({...frame,mask:["xx"]}).success).toBe(false);
});

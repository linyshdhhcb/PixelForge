import {test,expect} from "bun:test";
import {transformPixels,reflectMetadata} from "./studio-edit";
test("mirroring a sheet is frame-local, reversible and preserves timing",()=>{
 const data=Buffer.from([1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16]);
 const rects=[[0,0,2,1],[2,0,2,1]];
 const mirror=transformPixels(data,4,1,rects,"mirror");
 expect([...mirror]).toEqual([5,6,7,8,1,2,3,4,13,14,15,16,9,10,11,12]);
 expect(transformPixels(mirror,4,1,rects,"mirror")).toEqual(data);
 const meta={pivot:[3,2],attachments:{hand:[2,2]},events:[{atMs:30}],framesQA:[{bounds:[1,0,2,2]}]};
 const original=structuredClone(meta);
 reflectMetadata(meta,8);
 expect(meta).toEqual({pivot:[5,2],attachments:{hand:[6,2]},events:[{atMs:30}],framesQA:[{bounds:[5,0,2,2]}]});
 reflectMetadata(meta,8);expect(meta).toEqual(original);
 for(const invalid of [[],[[0,0,5,1]],[[0,0,2,1],[1,0,2,1]],[[0,0,2,0]]]){
   expect(()=>transformPixels(data,4,1,invalid,"mirror")).toThrow();
 }
});
test("color edits preserve alpha and reject empty operations",()=>{
 const pixels=Buffer.from([200,0,0,120,0,0,0,0]);
 expect([...transformPixels(pixels,2,1,[[0,0,2,1]],"ice")]).toEqual([80,152,200,120,0,0,0,0]);
 expect(()=>transformPixels(pixels,2,1,[[1,0,1,1]],"ice")).toThrow();
});

import {test,expect} from "bun:test";
import {readFileSync} from "node:fs";
import {readZip} from "@/lib/zip";
import {VoxelRecipe} from "@/contracts/voxel";
import {renderVoxels} from "../generation/engines/voxel/render";
import {transformSlices,VoxelChange} from "./voxel-change";

for(const name of ["cottage","roadster","fighter"]){
 test("selection and reflection preserve "+name+" slice geometry",async()=>{
   const zip=readZip(readFileSync("docs/media/voxel/"+name+".zip"));
   const recipe=VoxelRecipe.parse(JSON.parse(new TextDecoder().decode(zip.read("recipe.json"))));
   const mirror=transformSlices(recipe,{kind:"mirror"});
   expect(transformSlices(mirror.recipe,{kind:"mirror"}).recipe.slices).toBe(recipe.slices!);
   const {files}=await renderVoxels(mirror.recipe,128);
   const vox=Buffer.from(files.vox);
   const original=Buffer.from(zip.read("model.vox"));
   const cells=(b:Buffer)=>{
     const start=b.indexOf("XYZI")+12,count=b.readUInt32LE(start);
     return new Map(Array.from({length:count},(_,i)=>{
       const j=start+4+4*i;
       return [[b[j],b[j+1],b[j+2]].join(),b[j+3]!] as const;
     }));
   };
   const expected=cells(original),actual=cells(vox);
   expect(expected.size).toBe(actual.size);
   for(const [key,color] of expected){
     const [x,y,z]=key.split(",").map(Number);
     expect(actual.get([recipe.grid-1-x!,y,z].join())).toBe(color);
   }
   const raw=Buffer.from(recipe.slices!,"base64");
   const pos=raw.findIndex(Boolean);
   const layer=Math.floor(pos/1024)+1;
   const change={kind:"slice" as const,layer,cells:[[pos%1024,0]] as [number,number][]};
   const cut=transformSlices(recipe,change);
   expect(cut.changed).toBe(1);
   expect(transformSlices(cut.recipe,{...change,cells:[[pos%1024,raw[pos]!]]}).recipe.slices).toBe(recipe.slices!);
   expect((await renderVoxels(cut.recipe,128)).files.atlas.length).toBeGreaterThan(0);
   for(const cells of [[[1024,0]],[[0,256]],[[0,-1]],[[0,1],[0,2]],[[pos%1024,raw[pos]]],[[0,recipe.palette.length+1]]]){
     expect(()=>transformSlices(recipe,{...change,cells:cells as [number,number][]})).toThrow();
   }
   expect(()=>transformSlices(recipe,{...change,layer:99})).toThrow();
   const single=Buffer.alloc(raw.length);single[pos]=1;
   expect(()=>transformSlices({...recipe,slices:single.toString("base64")},change)).toThrow();
   expect(VoxelChange.safeParse({sourceRevisionId:"rev_test",operation:change}).success).toBe(true);
   expect(VoxelChange.safeParse({sourceRevisionId:"rev_test",operation:{...change,cells:[[1024,1]]}}).success).toBe(false);
   const from=raw.find(n=>n>0)!;
   const to=from===1?2:1;
   const result=transformSlices(recipe,{kind:"color",layers:[1,1],map:[[from,to]]});
   const bytes=Buffer.from(result.recipe.slices!,"base64");
   expect(bytes.subarray(1024)).toEqual(raw.subarray(1024));
   expect(()=>transformSlices(recipe,{kind:"color",layers:[1,99],map:[[from,to]]})).toThrow();
   expect(()=>transformSlices({...recipe,slices:undefined},{kind:"mirror"})).toThrow();
 });
}

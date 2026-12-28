import { test, expect } from "bun:test";
import sharp from "sharp";
import { shuffle } from "./probe";
import { inspectMaterial, materialHint } from "@/server/generation/engines/pixelbolt/material-review";
import { withQualityTrial } from "@/server/generation/engines/review/trial";

// Regions fixed on Q01 before inspecting any trial outputs. Each line is [left,top,right,bottom).
const regions = {
  S01:[5,10,26,23], S02:[4,10,26,24], S03:[6,1,25,12],
  I01:[9,10,25,24], I02:[1,1,15,15], I03:[1,2,27,20],
} as const;

for(const [id,[l,t,r,b]] of Object.entries(regions)) {
  test("Q03 local disruption, removal and palette control "+id,async()=>{
    const png=await Bun.file("tests/fixtures/quality-material/"+id+".png").bytes();
    const {data,info}=await sharp(png).ensureAlpha().raw().toBuffer({resolveWithObject:true});
    const n=info.height;
    const raw=Buffer.alloc(n*n*4);
    for(let row=0;row<n;row++) data.copy(raw,row*n*4,row*info.width*4,(row*info.width+n)*4);
    const changed = Buffer.from(raw), missing = Buffer.from(raw), remap = Buffer.from(raw);
    const indices:number[]=[];
    for(let y=t;y<b;y++) for(let x=l;x<r;x++) {
      const i=(y*n+x)*4;
      indices.push(i);
      missing.fill(0,i,i+4);
    }
    const cropped = Buffer.concat(indices.map(i=>raw.subarray(i,i+4)));
    const {out}=shuffle(cropped,4);
    indices.forEach((i,k)=>out.copy(changed,i,k*4,k*4+4));
    for(let i=0;i<remap.length;i+=4) if(remap[i+3]) remap[i]=255-remap[i]!;
    for(const [sample,kind] of [[missing,"missing"],[changed,"fragmented"]] as const) {
      const found = inspectMaterial(sample,n,{reference:raw}).evidence.find(e=>e.kind===kind);
      expect(found).toBeDefined();
      const [x,y,endX,endY]=found!.area;
      expect(x>=l-1 && y>=t-1 && endX<=r+1 && endY<=b+1).toBe(true);
      expect(found!.count).toBeGreaterThan(1);
      console.log(id,kind,found!.area.join(","),found!.count);
    }
    expect(inspectMaterial(remap,n,{reference:raw}).evidence).toEqual([]);
    expect(materialHint(raw,n,png)).toBe("");
    const samples:Uint8Array[]=[];
    expect(withQualityTrial(samples,()=>materialHint(raw,n,png))).toContain("connected area");
    expect(samples[0]).toEqual(png);
  });
}
test("Q03 explicit negative space, color bounds, invalid grid and protected edges",()=>{
  const p=new Uint8Array([220,30,0,255, 3,3,3,255, 0,0,0,0, 0,0,0,0]);
  const {evidence}=inspectMaterial(p,2,{background:5,features:[
    {kind:"material",area:[0,0,1,1],color:[255,255,255]},
    {kind:"cutout",area:[1,0,2,1]},
    {kind:"material",area:[0,1,1,2]},
  ]});
  expect(evidence.map(e=>e.kind)).toEqual(["color","filled","missing","edge"]);
  expect(()=>inspectMaterial(p,3)).toThrow();
  expect(()=>inspectMaterial(p,2,{features:[{area:[-1,0,2,2],kind:"cutout"}]})).toThrow();
});

import { expect, test } from "bun:test";
import { readZip } from "@/lib/zip";
import { VoxelRecipe } from "@/contracts/voxel";
import { bakeSections } from "@/server/generation/engines/voxel/bake";
import { compileVoxels } from "@/server/generation/engines/voxel/grid";
import { connectionAdvice, joinSections, sectionEvidence } from "@/server/generation/engines/voxel/section-review";
import { renderVoxels } from "@/server/generation/engines/voxel/render";
import { verifyVox } from "../../../tools/voxel/voxel-verify-real";

function fixture(slices:Buffer): VoxelRecipe {
  return {version:"voxel-recipe/3",grid:32,palette:["#123456","#bbcc66","#dd4444"],parts:[],slices:slices.toString("base64")};
}

for (const name of ["roadster","fighter","cottage"]) test("Q04 projection preserves "+name,async()=>{
  const pack=readZip(await Bun.file("docs/media/voxel/"+name+".zip").bytes());
  const recipe=VoxelRecipe.parse(JSON.parse(Buffer.from(pack.read("recipe.json")).toString()));
  const hits:Uint16Array[]=[];
  const {atlas}=await bakeSections(recipe,128,undefined,hits);
  expect(Buffer.from(atlas).equals(pack.read("views.png"))).toBe(true);
  const proof=sectionEvidence(Buffer.from(recipe.slices!,"base64"),hits);
  expect(proof.perView.every(groups=>groups.length>=2)).toBe(true);
  expect(verifyVox(recipe,Buffer.from(pack.read("model.vox"))).verified).toBe(true);
});

test("Q04 a front-to-back passage remains empty after a VOX round trip",async()=>{
  const raw=Buffer.alloc(12*1024);
  for(let z=0;z<12;z++) for(let y=10;y<22;y++) for(let x=5;x<27;x++) {
    if(z>=8||x<12||x>=20) raw[z*1024+y*32+x]=z>=8?2:1;
  }
  const recipe=fixture(raw);
  expect(joinSections(recipe,2)).toBeUndefined();
  const {files}=await renderVoxels(recipe,64);
  expect(verifyVox(recipe,Buffer.from(files.vox)).cells).toBe(raw.filter(Boolean).length);
  const {data}=compileVoxels(recipe);
  for(let y=10;y<22;y++) expect(data[16+32*(3+32*y)]).toBe(0);
});

test("Q04 attachment hints preserve detached pixels without closing gaps",async()=>{
  const raw=Buffer.alloc(12*1024);
  for(let z=0;z<12;z++) raw[z*1024+16*32+16]=1;
  raw[16*32+18]=2;
  const recipe=fixture(raw);
  const {data,components}=compileVoxels(recipe);
  expect(components).toBe(2);
  const copy=Uint8Array.from(data);
  expect(connectionAdvice(data,32)).toContain("[17,16,0]");
  expect(data).toEqual(copy);
  await expect(renderVoxels(recipe,64)).rejects.toThrow();
});

test("Q04 front occlusion, one-cell blade and rear accent are localized",async()=>{
  const raw=Buffer.alloc(12*1024);
  for(let z=0;z<12;z++) {
    for(let x=8;x<24;x++) raw[z*1024+16*32+x]=1;
    raw[z*1024+15*32+16]=2;
  }
  const hits:Uint16Array[]=[];
  await bakeSections(fixture(raw),64,undefined,hits);
  const evidence=sectionEvidence(raw,hits);
  expect(evidence.bands.every(b=>b.thin>0)).toBe(true);
  expect(evidence.perView[4]!.some(([color])=>color===1)).toBe(true);
  expect(evidence.observed[4*1024+15*32+16]! & 1).toBe(0);
  expect(evidence.observed[4*1024+15*32+16]! & 16).toBe(16);
  const lost=Buffer.from(raw);
  for(let i=0;i<lost.length;i++) if(lost[i]===2) lost[i]=1;
  expect(sectionEvidence(lost,hits).perView[4]!.some(([color])=>color===1)).toBe(false);
  hits[0]![0]=65535;
  expect(()=>sectionEvidence(raw,hits)).toThrow();
});

test("Q04 author opt-in joins a short gap in native coordinates or leaves the whole draft alone",()=>{
  for(const grid of [32,48] as const) {
    const raw=Buffer.alloc(12*1024);
    for(let z=0;z<12;z++) raw[z*1024+16*32+16]=1;
    raw[16*32+19]=2;
    const recipe={...fixture(raw),grid};
    expect(joinSections(recipe,1)).toBeUndefined();
    const joined=joinSections(recipe,2)!;
    expect(joined.links).toHaveLength(2);
    expect(joined.components).toBe(1);
    expect(joined.occupied).toBe(15);
    const changed=Buffer.from(joined.recipe.slices!,"base64");
    expect(changed[16*32+19]).toBe(2);
    expect(changed.filter((v,i)=>v!==raw[i]).length).toBe(2);
    expect(recipe.slices).toEqual(raw.toString("base64"));
    raw[0]=1;
    expect(joinSections({...fixture(raw),grid},2)).toBeUndefined();
  }
});

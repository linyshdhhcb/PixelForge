import { strict as assert } from "node:assert";
import { lstatSync, readFileSync } from "node:fs";
import sharp from "sharp";
import { readZip } from "@/lib/zip";
import { VoxelRecipe } from "@/contracts/voxel";
import { readModels } from "@/server/generation/engines/voxel/formats";
import { compileVoxels } from "@/server/generation/engines/voxel/grid";
import { bakeSections } from "@/server/generation/engines/voxel/bake";
import { sectionEvidence } from "@/server/generation/engines/voxel/section-review";
import { verifyVox } from "../../../tools/voxel/voxel-verify-real";
import {open,openDigest} from "./suite";
import {digest} from "./probe";

function faceCount(grid:Uint8Array,n:number) {
  let total=0;
  for (const [i,c] of grid.entries()) if(c) {
    for(const step of [1,n,n*n]) {
      const k=Math.floor(i/step)%n;
      if(!k||!grid[i-step]) total++;
      if(k===n-1||!grid[i+step]) total++;
    }
  }
  return total;
}

const root="artifacts/qa/quality-v1";
const cycle=process.argv[2]??"";
const delivered=new Map([..."VWFBC"].map(k=>[k,0] as [string,number]));
assert(/^q0[48]-v[1-9][0-9]?$/.test(cycle));
for(const dir of ["artifacts","artifacts/qa",root]) assert(lstatSync(dir).isDirectory());
for (const item of open) {
  if (!item.brief.voxel) continue;
  const dir=root+"/"+cycle+"-"+item.id;
  assert(lstatSync(dir).isDirectory());
  function read(name:string) {
    const path=dir+"/"+name;
    const st=lstatSync(path);
    assert(st.isFile() && st.size<=16777216);
    return readFileSync(path);
  }
  const record=JSON.parse(read("metrics.json").toString());
  assert(record.id===item.id && record.openDigest===openDigest && record.cycle===cycle);
  if(record.result!=="delivered") {
    console.log(item.id,record.calls,"failed",record.stage);
    continue;
  }
  const pack=read("0.zip");
  assert.equal(digest(pack),record.files["0.zip"]);
  const zip=readZip(pack,{maxEntries:8,maxEntryBytes:4194304,maxTotalBytes:16777216});
  for(const [key,name] of [["0.vox","model.vox"],["0.glb","model.glb"],["0-views.png","views.png"]] as const)
    assert.equal(digest(zip.read(name)),digest(read(key)));
  const recipe=VoxelRecipe.parse(JSON.parse(Buffer.from(zip.read("recipe.json")).toString()));
  const raw=Buffer.from(recipe.slices!,"base64");
  const strip=await sharp(zip.read("slices.png"),{limitInputPixels:40960}).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  assert(strip.info.width===32 && strip.info.height===raw.length/32);
  const colors=[0,...recipe.palette.map(hex=>parseInt(hex.slice(1)+"ff",16))];
  for(const [i,v] of raw.entries()) assert.equal(strip.data.readUInt32BE(i*4),colors[v]);
  const {cells}=verifyVox(recipe,read("0.vox"));
  const {data}=compileVoxels(recipe);
  const doc=await readModels(recipe,data,{vox:read("0.vox"),glb:read("0.glb")});
  let area=0;
  for(const mesh of doc.getRoot().listMeshes()) for(const p of mesh.listPrimitives()) {
    const pos=p.getAttribute("POSITION")!, indices=p.getIndices()!;
    for(let i=0;i<indices.getCount();i+=3) {
      const a=pos.getElement(indices.getScalar(i),[]);
      const b=pos.getElement(indices.getScalar(i+1),[]);
      const c=pos.getElement(indices.getScalar(i+2),[]);
      // Project triangles on the three coordinate planes. Only one area is nonzero.
      for(let j=0;j<3;j++) {
        const k=(j+1)%3;
        area+=128*Math.abs((b[j]!-a[j]!)*(c[k]!-a[k]!)-(b[k]!-a[k]!)*(c[j]!-a[j]!));
      }
    }
  }
  assert.equal(area,faceCount(data,recipe.grid));
  const hits:Uint16Array[]=[];
  const views=await bakeSections(recipe,item.brief.voxel.cellPx,undefined,hits);
  assert.equal(digest(views.atlas),digest(read("0-views.png")));
  const proof=sectionEvidence(raw,hits);
  const group=item.id.charAt(0);
  delivered.set(group,delivered.get(group)!+1);
  console.log(item.id,record.calls,cells,area,proof.observed.filter(Boolean).length,proof.perView.map(c=>c.length).join("/"));
}
for(const [group,n] of delivered) {
  if(n<2) {
    console.error(group+" failed technical gate ("+n+"/3)");
    process.exitCode=1;
  }
}

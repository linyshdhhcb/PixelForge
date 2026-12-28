import { expect, test } from "bun:test";
import { decode } from "fast-png";
import type { SharedPart, VoxelRecipe } from "@/contracts/voxel";
import { voxelMaterialPalette } from "@/domain/production/voxel-palette";
import { projectParts } from "./part-grid";
import { renderVoxels } from "./render";
import { compileVoxels } from "./grid";

const colors=voxelMaterialPalette();
const arch:SharedPart={name:"arched grip",shape:"handle",material:"metal",bounds:[8,4,14,23,20,17],color:6};

test("material shading uses only its own ramp and glints, keeping apertures and original palette intact",async ()=>{
  const {data,views}=projectParts([arch],32,colors.length,colors);
  const used=new Set(data);
  expect([5,6,7].every(c=>used.has(c))).toBe(true);
  expect([...used].every(c=>[0,5,6,7,12].includes(c))).toBe(true);
  const custom=["#010203","#cccccc","#aabbcc","#daaa00","#ff0022","#355599"];
  expect(new Set(projectParts([arch],32,6,custom).data)).toEqual(new Set([0,6]));
  const recipe:VoxelRecipe={version:"voxel-recipe/2",palette:colors,grid:32,parts:[{id:"arch",ops:[
    {op:"views",finish:"material/1",layers:[arch],...views}
  ]}]};
  expect(compileVoxels(recipe).components).toBe(1);
  const files=(await renderVoxels(recipe,64)).files;
  const atlas=decode(files.atlas);
  expect(atlas.data[(32*512+32)*4+3]).toBe(0);
  expect(Buffer.from(views.front,"base64")[22*32+16]).toBe(0);
  expect(data[8+32*14*32]).toBeGreaterThan(0);
  expect(JSON.parse(Buffer.from(files.metadata).toString()).finish).toBe("material/1");
  const op=recipe.parts[0]!.ops[0]!;
  if (op.op!=="views") throw Error("Missing views");
  op.finish="material/1-no-rim";
  const plain=(await renderVoxels(recipe,64)).files;
  const area=(image:Uint8Array)=>decode(image).data.filter((v,i)=>i%4===3 && v!==0).length;
  expect(area(plain.atlas)).toBeLessThan(area(files.atlas));
  expect(plain.vox).toEqual(files.vox);
  expect(JSON.parse(Buffer.from(plain.metadata).toString()).finish).toBe("material/1-no-rim");
});

test("arched, tapered and curved profiles keep their silhouette at both grid sizes",()=>{
  for (const n of [32,48] as const) {
    const volume=(shape:SharedPart["shape"])=>projectParts([
      {name:"profile",shape,material:"matte",bounds:[0,0,0,31,31,31],color:1}
    ],n,2).data;
    const center=n/2;
    const at=(data:Uint8Array,x:number,y:number)=>data[x+n*(y+n*center)];
    const door=volume("vault"),ring=volume("ring"),cone=volume("frustum");
    expect(at(door,0,n-1)).toBe(0);
    expect(at(door,center,n-1)).toBe(1);
    expect(at(door,0,1)).toBe(1);
    for(let y=0;y<n;y++) expect(at(ring,center,y)).toBe(0);
    expect(at(ring,0,0)).toBe(1);
    expect(at(cone,2,n-1)).toBe(0);
    expect(at(cone,center,n-1)).toBe(1);
    expect(at(cone,2,0)).toBe(1);
    const left=volume("fanLeft"), right=volume("fanRight");
    expect(at(left,0,center)).toBe(1);
    expect(at(left,0,0)).toBe(0);
    for(let y=0;y<n;y++) for(let x=0;x<n;x++) expect(at(left,x,y)).toBe(at(right,n-x-1,y));
  }
});

test("surface paint follows curved geometry without increasing volume or filling a hollow",()=>{
  const hollow:SharedPart={name:"shell",shape:"bowl",material:"wood",bounds:[4,0,4,27,22,27],color:3};
  const relief:SharedPart={name:"rim",shape:"front",material:"ink",bounds:[2,15,27,29,17,27],color:11};
  const before=projectParts([hollow],48,12,colors);
  const {data,views}=projectParts([hollow,relief],48,12,colors);
  expect(data.every((c,i)=>Boolean(c)===Boolean(before.data[i]))).toBe(true);
  expect(Buffer.from(views.front,"base64").filter(c=>c===11).length).toBeGreaterThan(60);
  expect(Buffer.from(views.back,"base64").includes(11)).toBe(false);
  expect(data[24+48*(18+48*24)]).toBe(0);
  expect(data[24+48*48*24]).toBeGreaterThan(0);
});

test("slanted beams retain their endpoints, registration and camera side across resolutions",()=>{
  const brace:SharedPart={name:"brace",shape:"beam",material:"ink",bounds:[1,0,27,30,25,4],color:11};
  const {data,views}=projectParts([brace],32,12,colors);
  expect(data[1+32*32*27]).toBe(11);
  expect(data[30+32*(25+32*4)]).toBe(11);
  expect(Buffer.from(views.side,"base64")[31*32+4]).toBe(11);
  expect(Buffer.from(views.side,"base64")[31*32+27]).toBe(0);
});

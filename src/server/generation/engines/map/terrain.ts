import { checkSharedEdges } from "./shared-edges";
import { DomainFailure } from "../../../errors";
import {z} from "zod";
import sharp from "sharp";
import {engineCatalog,type AssetEngine} from "../engine-sdk";
import {derive,inspect,inspectRaster,projectStyle,approved} from "../derived";
import {digest} from "../review/evidence";
import type {Studio} from "../../../studio";

const coordinate=z.number().int().min(0).max(16384);
export const terrainSettings=z.strictObject({
  size:z.number().int().min(8).max(64),seed:z.number().int().min(0).max(0xffffffff),
  roughness:z.number().min(0).max(.24),rotation:z.number().int().min(0).max(3),
  textures:z.array(z.strictObject({id:z.string().min(1),x:coordinate,y:coordinate})).min(2).max(8),
  corners:z.array(z.array(z.number().int().min(0).max(7)).min(2).max(33)).min(2).max(33)
});
export type Terrain=z.infer<typeof terrainSettings>;
export function rotate<T>(grid:T[][]):T[][]{
  return grid[0]!.map((_,x)=>grid.map(row=>row[x]!).reverse());
}
export async function terrain(input:Terrain,images:Uint8Array[]){
  const {size,seed,roughness,rotation,textures,corners}=terrainSettings.parse(input);
  if(images.length!==textures.length||corners.some(r=>r.length!==corners[0]!.length||r.some(v=>v>=textures.length)))
    throw Error("Invalid texture index or grid");
  let grid=corners;
  for(let i=0;i<rotation;i++)grid=rotate(grid);
  const patches=await Promise.all(textures.map(({x,y},i)=>sharp(images[i]!,{limitInputPixels:16777216})
    .extract({left:x,top:y,width:size,height:size}).toColourspace("srgb").ensureAlpha().raw().toBuffer()));
  for (const index of new Set(grid.flat())) {
    if (!patches[index]!.some((value,i)=>i%4===3 && value>0)) {
      throw new DomainFailure("validation_failed","Terrain texture is empty.",{
        reason:"empty_terrain_texture",index,
      });
    }
  }
  const cols=grid[0]!.length-1,rows=grid.length-1,width=cols*size,height=rows*size;
  const data=Buffer.alloc(width*height*4);
  const masks:number[][]=[];
  function noise(x:number,y:number){
    let h=seed^Math.imul(x,374761393)^Math.imul(y,668265263);
    h=Math.imul(h^(h>>>13),1274126177);
    return ((h^(h>>>16))>>>0)/4294967296;
  }
  function warp(x:number,y:number,salt:number){
    const ix=Math.floor(x/size),iy=Math.floor(y/size),u=x/size-ix,v=y/size-iy;
    const a=noise(ix+salt,iy)*(1-u)+noise(ix+salt+1,iy)*u;
    const b=noise(ix+salt,iy+1)*(1-u)+noise(ix+salt+1,iy+1)*u;
    return Math.floor((a*(1-v)+b*v)*size*.85);
  }
  for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){
    const ids=[grid[j]![i]!,grid[j]![i+1]!,grid[j+1]![i+1]!,grid[j+1]![i]!];
    masks.push(textures.map((_,k)=>ids.reduce((mask,id,q)=>mask|(id===k?1<<q:0),0)));
    for(let y=0;y<size;y++)for(let x=0;x<size;x++){
      const u=x/(size-1),v=y/(size-1),gx=i*(size-1)+x,gy=j*(size-1)+y;
      const weights=[(1-u)*(1-v),u*(1-v),u*v,(1-u)*v];
      // Shared lattice coordinates make both sides of a seam use the same noise and texel.
      let best=-1,material=0;
      for(let k=0;k<textures.length;k++){
        let sum=0;
        for(let q=0;q<4;q++)if(ids[q]===k)sum+=weights[q]!;
        // Broad shoulders with small clusters of scattered soil on the transition.
        const cluster=noise(Math.floor(gx/3)+k*103,Math.floor(gy/3));
        const score=sum*(1+roughness*(2*(.72*cluster+.28*noise(gx+k*103,gy))-1));
        if(score>best){best=score;material=k}
      }
      const fade=16*u*(1-u)*v*(1-v);
      const shift=(salt:number)=>Math.round(fade*size*roughness*(noise(i+salt,j)-.5));
      const tx=(gx+warp(gx,gy,47)+shift(17)+size)%size;
      const ty=(gy+warp(gx,gy,98)+shift(31)+size)%size;
      const p=(ty*size+tx)*4;
      patches[material]!.copy(data,((j*size+y)*width+i*size+x)*4,p,p+4);
    }
  }
  const seams=checkSharedEdges(data,width,height,size);
  const graphic=await inspectRaster(await sharp(data,{raw:{width,height,channels:4}}).png().toBuffer());
  return {...graphic,metadata:{sampler:"corners/3",seed,roughness,rotation,textures,corners,cols,rows,size,masks,seams,order:["NW","NE","SE","SW"]}};
}
const engine:AssetEngine={id:"terrain",version:"corners/3",capabilities:()=>[],supports:()=>false,inspect,
  estimate:()=>({modelRuns:0,outputBytes:18000000}),
  async prepare(){throw Error("Expected agent terrain parameters")},
  async generate(value,_,ctx){
    const {settings,hashes}=z.strictObject({settings:terrainSettings,hashes:z.array(z.string())}).parse(value);
    const images=await Promise.all(settings.textures.map(async(t,i)=>{
      const png=await ctx.readDependency(t.id,"png");
      if(digest(png)!==hashes[i])throw Error("Texture changed");
      return png;
    }));
    return terrain(settings,images);
  }};
export const terrains=engineCatalog([engine]);
export function terrainPlan(s:Studio,project:string,request:unknown){
  const settings=terrainSettings.parse(request),style=projectStyle(s,project);
  const {textures,corners,size}=settings;
  if(corners.some(r=>r.length!==corners[0]!.length||r.some(n=>n>=textures.length)))
    throw Error("Invalid terrain grid");
  const hashes=textures.map(t=>{
    const f=approved(s,project,t.id);
    const {width,height}=f.metadata as {width:number;height:number};
    if(!(t.x+size<=width&&t.y+size<=height))throw Error("Texture outside source");
    return f.sha256;
  });
  return {version:engine.version,style:style.id,settings,hashes};
}
export async function createTerrain(s:Studio,project:string,request:unknown,worker?:import("../../../jobs/context").HandlerContext){
  const {settings,style,hashes}=terrainPlan(s,project,request);
  const ids=settings.textures.map(t=>t.id);
  return derive(s,project,"Terrain "+settings.seed,style,[...new Set(ids)],engine,{settings,hashes},undefined,worker);
}

import {z} from "zod";
import sharp from "sharp";
import type {Studio} from "../../studio";
import {approved,derive,inspect,inspectRaster,projectStyle} from "./derived";
import {digest} from "./review/evidence";
import {engineCatalog,type AssetEngine} from "./engine-sdk";
import {readPngInfo} from "@/lib/media/png";

const grid=z.number().int().min(2).max(512);
const config=z.strictObject({id:z.string().min(1),hash:z.string().length(64),width:grid,height:grid,
  colors:z.array(z.string().regex(/^#[0-9a-f]{6}$/i)).min(1).max(256),partial:z.boolean(),dither:z.boolean()});
export type Grid=z.infer<typeof config>;
export async function pixelate(bytes:Uint8Array,input:Grid){
  const {width,height,colors,partial,dither,hash}=config.parse(input);
  const info=readPngInfo(bytes);
  if(!info||digest(bytes)!==hash||width>info.width||height>info.height)throw Error("Invalid grid or source");
  const palette=colors.map(c=>Buffer.from(c.slice(1),"hex"));
  const raw={width,height,channels:4 as const};
  const data=await sharp(bytes,{limitInputPixels:16777216}).toColourspace("srgb").ensureAlpha()
    .resize(width,height,{fit:"fill",kernel:"linear"}).raw().toBuffer();
  for(let i=0;i<data.length;i+=4){
    const alpha=data[i+3]!;
    if(!alpha||(!partial&&alpha<128)){data.fill(0,i,i+4);continue}
    const x=i/4%width,y=Math.floor(i/4/width);
    const bias=dither?[-12,4,12,-4][(x%2)+2*(y%2)]!:0;
    let best=Infinity,chosen=palette[0]!;
    for(const c of palette){
      const score=(data[i]!+bias-c[0]!)**2+(data[i+1]!+bias-c[1]!)**2+(data[i+2]!+bias-c[2]!)**2;
      if(score<best){best=score;chosen=c}
    }
    data.set(chosen,i);data[i+3]=partial?alpha:255;
  }
  return inspectRaster(await sharp(data,{raw}).png().toBuffer());
}
const converter:AssetEngine={id:"pixel-converter",version:"grid/1",capabilities:()=>[],supports:()=>false,
  estimate:()=>({modelRuns:0,outputBytes:1100000}),inspect,
  async prepare(){throw Error("Use approved input recipe")},
  async generate(value,_,ctx){const recipe=config.parse(value);return pixelate(await ctx.readDependency(recipe.id,"png"),recipe)}};
export const converters=engineCatalog([converter]);
export function conversion(s:Studio,project:string,id:string,width:number,height:number,dither=false){
  const style=projectStyle(s,project),file=approved(s,project,id);
  const recipe=config.parse({width,height,dither,id,hash:file.sha256,colors:style.payload.palette.colors.map(c=>c.hex),
    partial:style.payload.transparency==="partial"});
  const meta=file.metadata as {width:number;height:number};
  if(!(width<=meta.width&&height<=meta.height))throw Error("Expected downsampling");
  return {recipe,style:style.id,version:converter.version};
}
export function convert(s:Studio,project:string,id:string,width:number,height:number,dither=false,worker?:import("../../jobs/context").HandlerContext){
  const {recipe,style,version}=conversion(s,project,id,width,height,dither);
  return derive(s,project,"Pixel "+width+"×"+height,style,[id],converters.lookup("pixel-converter",version)!,recipe,undefined,worker);
}

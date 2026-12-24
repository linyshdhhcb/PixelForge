import {z} from "zod";
import sharp from "sharp";
import {engineCatalog,type AssetEngine} from "./engine-sdk";
import {derive,inspect,inspectRaster,projectStyle} from "./derived";
import {Insets} from "@/contracts/common";
import type {Studio} from "../../studio";
import type {Graphic} from "@/contracts/asset-ir";

const size=z.number().int().min(8).max(1024);
const color=z.string().regex(/^#[0-9a-f]{6}$/i);
const coord=z.number().int().min(0).max(1024);
export const vectorGeometry=z.strictObject({
  width:size,height:size,nineSlice:Insets.optional(),titleHeight:z.int().min(1).max(256).optional(),
  paths:z.array(z.strictObject({points:z.array(z.tuple([coord,coord])).min(2).max(128),
    fill:color.optional(),stroke:color.optional(),weight:z.number().int().min(1).max(32).default(1),
    closed:z.boolean().default(true)})).min(1).max(128)
});
const schema=z.strictObject({geometry:vectorGeometry,colors:z.array(color).max(256)});
export function panelLayout(width:number,height:number,n:z.infer<typeof Insets>,titleHeight=0){
  size.parse(width);size.parse(height);Insets.parse(n);
  const w=width-n.left-n.right,h=height-n.top-n.bottom;
  if(w<1||h<1||!Number.isInteger(titleHeight)||titleHeight<0||titleHeight>n.top)
    throw Error("Invalid panel content or title");
  return {content:[n.left,n.top,w,h],...(titleHeight&&{title:[n.left,n.top-titleHeight,w,titleHeight]}),
    minSize:[n.left+n.right+1,n.top+n.bottom+1]};
}
export function editable(value:unknown){
  const {geometry:g,colors}=schema.parse(value);
  const {width:w,height:h,nineSlice:n}=g;
  if(n&&(n.left+n.right>=w||n.top+n.bottom>=h))throw Error("Empty stretch center");
  if(g.titleHeight&&!n)throw Error("A title requires a panel");
  if(n)panelLayout(w,h,n,g.titleHeight);
  const allowed=new Set(colors.map(c=>c.toLowerCase()));
  const paths=g.paths.map((p,i)=>{
    if(!(p.fill||p.stroke)||p.fill&&p.points.length<3||p.points.some(([x,y])=>x>w||y>h))throw Error("Invalid path");
    for(const c of [p.fill,p.stroke])if(c&&allowed.size&&!allowed.has(c.toLowerCase()))throw Error("Outside project palette");
    const d="M"+p.points.map(pair=>pair.join(" ")).join("L")+(p.closed?"Z":"");
    return `<path id="shape-${i}" d="${d}" fill="${p.fill??"none"}" stroke="${p.stroke??"none"}" stroke-width="${p.weight}" stroke-linejoin="round"/>`;
  });
  const slice=n?` data-nine-slice="${n.left} ${n.top} ${n.right} ${n.bottom}"`:"";
  const svg=Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" shape-rendering="crispEdges"${slice}${g.titleHeight?` data-title-height="${g.titleHeight}"`:""}>${paths.join("")}</svg>`);
  return {svg,g};
}
export async function renderVector(input:unknown):Promise<Graphic>{
  const {svg,g:{width:w,height:h,nineSlice:n,titleHeight}}=editable(input);
  const out=await inspectRaster(await sharp(svg).png().toBuffer());
  if(n)out.metadata={panel:panelLayout(w,h,n,titleHeight)};
  if(n)out.catalog={family:"ui",kind:"panel",payload:{logicalSize:[w,h],image:{fileId:"prop",rect:[0,0,w,h]},
    nineSlice:n,contentPadding:n,stretch:{center:"stretch",edges:"stretch"},minSize:[n.left+n.right+1,n.top+n.bottom+1]}};
  return out;
}
const engine:AssetEngine={id:"vector",version:"paths/1",capabilities:()=>[],supports:()=>false,inspect,
  estimate:()=>({modelRuns:0,outputBytes:5000000}),generate:renderVector,
  async prepare(){throw Error("Expected restricted geometry")}};
export const vectors=engineCatalog([engine]);
export function vectorPlan(s:Studio,project:string,input:unknown){
  const {id,payload}=projectStyle(s,project);
  const strict=payload.palette.policy==="strict"||payload.locks?.includes("palette");
  const recipe=schema.parse({geometry:input,colors:strict?payload.palette.colors.map(c=>c.hex):[]});
  editable(recipe);
  return {recipe,version:engine.version,style:id};
}
export function createVector(s:Studio,project:string,input:unknown,worker?:import("../../jobs/context").HandlerContext){
  const {style:id,recipe}=vectorPlan(s,project,input);
  const {svg,g}=editable(recipe);
  return derive(s,project,g.nineSlice?"Vector panel":"Vector icon",id,[],engine,recipe,
    {format:"svg",mime:"application/octet-stream",bytes:svg},worker);
}

// Stretch the center in source space while preserving the corner coordinates.
export function resizePanel(input:unknown,width:number,height:number){
  const {g}=editable({geometry:input,colors:[]});
  const n=g.nineSlice;
  size.parse(width);size.parse(height);
  if(!n||width<=n.left+n.right||height<=n.top+n.bottom)throw Error("Invalid panel size");
  panelLayout(width,height,n,g.titleHeight);
  function axis(x:number,from:number,to:number,start:number,end:number){
    if(x<=start)return x;
    if(x>=from-end)return x+to-from;
    return start+Math.round((x-start)*(to-start-end)/(from-start-end));
  }
  return {...g,width,height,paths:g.paths.map(p=>({...p,points:p.points.map(([x,y])=>[
    axis(x,g.width,width,n.left,n.right),axis(y,g.height,height,n.top,n.bottom)
  ])}))};
}

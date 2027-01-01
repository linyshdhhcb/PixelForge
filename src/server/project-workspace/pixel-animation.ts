import sharp from "sharp";
import type { z } from "zod";
import { createHash } from "node:crypto";
import { isCustomStage, type EffectTrack } from "@/contracts/pixel-project";
import { rasterIR } from "@/contracts/asset-ir";
import type { AssetPreview } from "@/contracts/asset-plan";
import { ClipPayload } from "@/contracts/sprites";
import { ItemPayload, VfxPayload } from "@/contracts/vfx-item";
import { composite } from "@/lib/pixel-composite";
import { getAsset, getStyleRevision, publishRevision } from "../catalog/catalog";
import { registerProjectFiles } from "../catalog/project-removal";
import { DomainFailure } from "../errors";
import { observe } from "../observability";
import type { Studio } from "../studio";
import { candidateProject, type PixelWrite } from "./pixel-project";
import { availableImage, outputFor, sourceEdges, sourceFor } from "./workspace-revisions";

type Timed = { name:string; rect:[number,number,number,number]; durationMs:number };
function reject(reason:string):never { throw new DomainFailure("validation_failed",reason); }

function stagedPayload(vfx:VfxPayload,track:EffectTrack,frames:Timed[],empty:Set<number>) {
  const stages:Array<NonNullable<AssetPreview["stages"]>[number]&{sourceRevisionId?:string}>=[];
  const events:NonNullable<VfxPayload["events"]>=[];
  let elapsed=0;
  const cells=frames.map(({rect,durationMs},i)=>{
    const {stage,id,events:names}=track.frames[i]!;
    let segment=stages.at(-1);
    if(segment?.stage!==stage){
      const origin=vfx.stages?.find(s=>s.stage===stage);
      const label=track.labels?.[stage];
      segment={...origin,stage,...(label&&{label}),firstFrame:i,frameCount:0,durationMs:0};
      stages.push(segment);
    }
    segment.frameCount++;segment.durationMs+=durationMs;
    for(const name of names)events.push({name,frameId:id,atMs:elapsed});
    elapsed+=durationMs;
    return {frameId:id,durationMs,fileId:empty.has(i)?null:"prop",rect:empty.has(i)?null:rect,sourceOffset:[0,0]};
  });
  // Portable v1 accepts only built-in phases and slug event IDs. The editable
  // snapshot and preview sidecar retain every display name and exact boundary.
  const portableStages=stages.some(s=>isCustomStage(s.stage))?undefined:stages.map(({label,...s})=>s);
  const portableEvents=events.map(e=>({...e,name:/^[a-z0-9][a-z0-9_.-]{0,63}$/.test(e.name)?e.name:
    "event-"+createHash("sha256").update(e.name).digest("hex").slice(0,32)}));
  const payload=VfxPayload.parse({...vfx,frames:cells,stages:portableStages,events:portableEvents});
  return {payload,stages,events};
}

function payloadFor(family:string, kind:string, original:unknown, frames:Timed[]) {
  if (family==="character" && kind==="clip") {
    const clip=ClipPayload.parse(original);
    return {...clip,playback:"loop",frames:frames.map(({name,rect,durationMs},i)=>{
      const old=clip.frames[i];
      return {frameId:old?.frameId??name,durationMs,sockets:old?.sockets??[],rootOffset:old?.rootOffset??[0,0],
        layers:[{partId:"body",fileId:"prop",rect,offset:[0,0]}]};
    })};
  }
  if (family==="vfx") {
    const vfx=VfxPayload.parse(original);
    if (vfx.stages?.length) reject("Missing effect timeline.");
    return {...vfx,loop:true,frames:frames.map(({name,rect,durationMs},i)=>({
      frameId:vfx.frames[i]?.frameId??name,fileId:"prop",sourceOffset:[0,0],rect,durationMs
    }))};
  }
  if (family==="item") {
    const item=ItemPayload.parse(original);
    return {...item,representations:item.representations.map(rep=>({...rep,rect:frames[0]!.rect}))};
  }
  return original;
}

export async function submitPixelAnimation(studio:Studio, projectId:string, assetId:string, input:z.infer<typeof PixelWrite>) {
  const {db}=studio;
  const source=sourceFor(db,projectId,assetId,input.sourceRevisionId);
  const {frame}=availableImage(source);
  const previous=outputFor(db,projectId,source);
  const report=source.technicalReport as {spec?:{form?:string;palette?:{policy:string;colors:string[]}};
    raster?:{pivot?:number[]};recipe?:unknown;recipeKey?:unknown;referencePlan?:unknown;referenceOnly?:boolean};
  if (!previous || previous.modelFiles || report?.referenceOnly || !["still","clip"].includes(report?.spec?.form??"") ||
      frame.fileKey!=="prop" || source.files.some(f=>!["prop","metadata","aseprite-source"].includes(f.fileKey)) ||
      (previous.preview && (previous.preview.kind!=="animation" || input.frame===undefined))) {
    throw new DomainFailure("capability_missing","This revision is not an editable sprite or animation.");
  }
  const {book,attach}=candidateProject(studio,projectId,assetId,input);
  if (!await studio.blobs.verify(frame.sha256)) reject("Invalid source image.");
  const effect=book.effect;
  const vfx=effect?VfxPayload.parse(source.payload):undefined;
  const {w,h}=book, n=book.layers[0]!.cells.length;
  const layers=book.layers.map(l=>({...l,cells:l.cells.map(cell=>new Uint8ClampedArray(Buffer.from(cell,"base64")))}));
  const style=source.styleRevisionId?getStyleRevision(db,projectId,source.styleRevisionId).payload:null;
  const palette=report.spec?.palette;
  const limits=[style?.palette.policy==="strict"?style.palette.colors.map(c=>c.hex):null,
    palette?.policy==="strict"?palette.colors:null].flatMap(list=>list?[new Set(list.map(c=>c.toLowerCase()))]:[]);
  const colors=new Set<number>();
  let foreground=0;
  // Match PixelFX rows when possible. Prime frame counts must not create a
  // single oversized column, and padding must stay within the atlas budget.
  const maxColumns=Math.min(n,Math.floor(8192/w));
  const start=effect?Math.min(8,maxColumns):maxColumns;
  const fits=(cols:number)=>Math.ceil(n/cols)*h<=8192&&Math.ceil(n/cols)*cols*w*h<=4194304;
  let columns=start;
  while(columns>0&&!fits(columns))columns--;
  if(!columns){
    columns=start+1;
    while(columns<=maxColumns&&!fits(columns))columns++;
    if(columns>maxColumns)reject("Animation exceeds atlas limits.");
  }
  const width=w*columns,height=h*Math.ceil(n/columns);
  const atlas=Buffer.alloc(width*height*4);
  const empty=new Set<number>();
  const frames:Timed[]=[];
  for(let i=0;i<n;i++){
    const before=foreground;
    const cell=composite({...book,layers},i);
    const x=i%columns*w,y=Math.floor(i/columns)*h;
    for(let j=0;j<cell.length;j+=4){
      if(!cell[j+3])continue;
      const color=(cell[j]!<<16)|(cell[j+1]!<<8)|cell[j+2]!;
      if(((vfx?vfx.alpha!=="partial":style?.transparency==="binary")&&cell[j+3]!==255)||
        (!colors.has(color)&&limits.some(set=>!set.has("#"+color.toString(16).padStart(6,"0")))))
        reject("Frame violates the source palette or alpha rules.");
      foreground++;
      colors.add(color);
    }
    for(let row=0;row<h;row++)atlas.set(cell.subarray(row*w*4,(row+1)*w*4),((y+row)*width+x)*4);
    if(before===foreground)empty.add(i);
    frames.push({name:effect?.frames[i]?.id??"frame-"+(i+1),rect:[x,y,w,h],durationMs:book.durations?.[i]??Math.round(1000/book.fps)});
  }
  if(!foreground)reject("Animation has no visible pixels.");
  const staged=vfx&&effect?stagedPayload(vfx,effect,frames,empty):undefined;
  const playback=effect?.playback??"loop";
  const preview:AssetPreview={kind:"animation",playback,
    frames:effect?frames.map((f,i)=>({...f,events:effect.frames[i]!.events})):frames,
    ...(staged&&{stages:staged.stages!.map(({sourceRevisionId,...info})=>info)})};
  const asset=getAsset(db,projectId,assetId);
  const payload=staged?.payload??payloadFor(asset.family,asset.kind,source.payload,frames);
  const pivot=staged?.payload.pivot??report.raster?.pivot??[Math.floor(w/2),h-1];
  const png=await sharp(atlas,{raw:{width,height,channels:4}}).png().toBuffer();
  const metadata=Buffer.from(JSON.stringify({width,height,pivot,preview,playback,
    ...(staged&&{logicalSize:staged.payload.logicalSize,attachments:staged.payload.attachments,alpha:staged.payload.alpha,
      stages:staged.stages,events:staged.events}),
    totalDurationMs:frames.reduce((s,f)=>s+f.durationMs,0)}));
  return registerProjectFiles(studio,projectId,[png,metadata],blobs=>{
    sourceFor(db,projectId,assetId,source.id);
    const image=blobs[0]!,sidecar=blobs[1]!;
    const {recipe,recipeKey,referencePlan,...base}=report;
    const revision=publishRevision(db,studio.clock,{
      projectId,assetId,predecessorId:source.id,styleRevisionId:source.styleRevisionId,origin:"edit",payload,
      edges:sourceEdges(db,projectId,source.id),
      files:[
        {fileKey:"prop",role:"normalized",idx:0,blob:{...image,mime:"image/png",modality:"raster",metadata:{width,height}}},
        {fileKey:"metadata",role:"metadata",idx:0,blob:{...sidecar,mime:"application/json",modality:"data",metadata:{purpose:"pixel-animation"}}}
      ],
      technicalReport:{...base,spec:{...report.spec,form:"clip",frameCount:n},foreground,paletteColors:colors.size,
        raster:rasterIR({width,height,pivot,preview},image.sha256),
        workspaceEdit:{version:1,sourceRevisionId:source.id,machinePassed:true,strategy:"pixel-animation",...(effect&&{effect}),
          sourceHash:frame.sha256,outputHash:image.sha256,output:{width,height,preview}}}
    });
    const version=attach(revision.id,image.sha256);
    observe("revision.candidate",{assetId,revisionId:revision.id,frameCount:n,version,outcome:"passed"});
    return {id:revision.id,version};
  });
}

import {readArt} from "./revision-art";
import sharp from "sharp";
import {z} from "zod";
import {Id} from "@/contracts/common";
import {getBlob,getStyleRevision,publishRevision,type PublishFile} from "../catalog/catalog";
import {DomainFailure} from "../errors";
import type {WorkerDeps} from "../jobs/context";
import {availableImage,outputFor,readPng,sourceFor,sourceEdges} from "./workspace-revisions";

export const StudioEdit=z.strictObject({sourceRevisionId:Id,action:z.enum(["amber","ice","mirror"])});
type Action=z.infer<typeof StudioEdit>["action"];
type Rect=readonly number[];
function reject():never{throw new DomainFailure("validation_failed","Unsupported source, selection or unchanged pixels.")}

export function transformPixels(data:Buffer,w:number,h:number,frames:Rect[],action:Action){
 const result=Buffer.from(data);
 const touched=new Uint8Array(w*h);
 if(!frames.length||frames.length>1024||data.length!==w*h*4)reject();
 for(const rect of frames){
   if(rect.length!==4||!rect.every(Number.isSafeInteger))reject();
   const [x,y,width,height]=rect as [number,number,number,number];
   if(x<0||y<0||width<1||height<1||x+width>w||y+height>h)reject();
   for(let j=y;j<y+height;j++)for(let i=0;i<width;i++){
     const k=j*w+x+i;
     if(touched[k])reject();
     touched[k]=1;
     if(action==="mirror"){
       data.copy(result,4*(j*w+x+width-i-1),k*4,k*4+4);
     }else if(data[k*4+3]){
       const rgb=data.subarray(k*4,k*4+3);
       const max=Math.max(...rgb);
       if(max-Math.min(...rgb)<16||max<58)continue;
       const ratios=action==="amber"?[1,.58,.24]:[.4,.76,1];
       ratios.forEach((r,c)=>result[k*4+c]=Math.round(max*r));
     }
   }
 }
 if(result.equals(data))reject();
 return result;
}

export function reflectMetadata(meta:Record<string,unknown>,width:number){
 function point(p:unknown){
   if(!Array.isArray(p)||p.length!==2||!p.every(Number.isFinite))reject();
   p[0]=width-p[0];
 }
 if(meta.pivot)point(meta.pivot);
 if(meta.attachments)Object.values(meta.attachments).forEach(point);
 if(Array.isArray(meta.framesQA))for(const entry of meta.framesQA){
   const r=entry.bounds;
   if(r)r[0]=width-r[0]-r[2];
 }
}

export async function studioEdit(studio:WorkerDeps,projectId:string,assetId:string,input:z.infer<typeof StudioEdit>){
 const {db,blobs}=studio;
 const source=sourceFor(db,projectId,assetId,input.sourceRevisionId);
 const output=outputFor(db,projectId,source);
 const report=source.technicalReport as {spec?:{form?:string;palette?:{policy:string}};recipe?:unknown;recipeKey?:unknown};
 if(readArt(report?.recipe)||!output||!report?.spec||!["still","clip"].includes(report.spec.form??"")||output.modelFiles||
    source.files.some(f=>!["prop","metadata"].includes(f.fileKey)))reject();
 const style=source.styleRevisionId?getStyleRevision(db,projectId,source.styleRevisionId).payload:null;
 if(input.action!=="mirror"&&(report.spec.palette?.policy==="strict"||style?.palette.policy==="strict"))reject();
 const {frame,width,height}=availableImage(source);
 for(const f of source.files)if(!await blobs.verify(f.sha256))reject();
 const preview=output.preview;
 if(input.action==="mirror" && (report.spec as {variant?:{direction?:string}}).variant?.direction)reject();
 if(preview&&preview.kind!=="animation"||report.spec.form==="clip"&&!preview)reject();
 const rects=preview?preview.frames.map(f=>f.rect):[[0,0,width,height]];
 const pixels=await readPng(await blobs.read(frame.sha256),width,height);
 const result=transformPixels(pixels,width,height,rects,input.action);
 const png=await sharp(result,{raw:{width,height,channels:4}}).png().toBuffer();
 const files:PublishFile[]=[];
 for(const f of source.files){
   const blob=getBlob(db,f.sha256)!;
   let data:Uint8Array|undefined;
   if(f.fileKey==="prop")data=png;
   else if(input.action==="mirror"){
     const w=rects[0]![2]!;
     if(rects.some(r=>r[2]!==w))reject();
     const meta=JSON.parse(new TextDecoder().decode(await blobs.read(f.sha256)));
     reflectMetadata(meta,w);
     data=Buffer.from(JSON.stringify(meta));
   }
   files.push({fileKey:f.fileKey,idx:f.idx,role:f.role,blob:data?{...blob,...await blobs.putBytes(data)}:blob});
 }
 // The parent holds the editable drawing. Never replay its unmodified recipe as this revision.
 const {recipe,recipeKey,...base}=report;
 return db.transaction(()=>{
   sourceFor(db,projectId,assetId,source.id);
   const revision=publishRevision(db,studio.clock,{projectId,assetId,predecessorId:source.id,
    payload:source.payload,styleRevisionId:source.styleRevisionId,origin:"edit",files,
    edges:sourceEdges(db,projectId,source.id),technicalReport:{...base,workspaceEdit:{
      version:1,sourceRevisionId:source.id,machinePassed:true,strategy:"studio-"+input.action,output:{preview}}}});
   return {id:revision.id};
 });
}

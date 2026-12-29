import {useEffect,useLayoutEffect,useRef,useState} from "react";
import {requestApi} from "../../../../shared/api-client";
import {media} from "../../project-shell";
import type {Variant} from "../../types";

export type Artifact=NonNullable<Variant["artifact"]>;
type Frame={rect:number[];yaw?:number;durationMs?:number};
export type Sheet={image:HTMLImageElement;frames:Frame[];colorsAt:(index:number)=>string[];start:number;url:string};
export const category=(a:Artifact)=>a.modelFiles?0:a.preview?.kind==="animation"?2:1;
function palette(img:HTMLImageElement,frame:Frame){
 const c=document.createElement("canvas");
 const [x,y,w,h]=frame.rect as [number,number,number,number];
 c.width=Math.min(256,w);c.height=Math.min(256,h);
 const g=c.getContext("2d")!;
 g.imageSmoothingEnabled=false;
 g.drawImage(img,x,y,w,h,0,0,c.width,c.height);
 const d=g.getImageData(0,0,c.width,c.height).data;
 const counts=new Map<number,number>();
 for(let i=0;i<d.length;i+=4){
   if(!d[i+3])continue;
   const rgb=d[i]!*65536+d[i+1]!*256+d[i+2]!;
   counts.set(rgb,(counts.get(rgb)??0)+1);
 }
 return [...counts].sort((a,b)=>b[1]-a[1]).slice(0,7).map(([rgb])=>"#"+rgb.toString(16).padStart(6,"0"));
}
export async function loadSheet(project:string,a:Artifact,signal:AbortSignal):Promise<Sheet>{
 const kind=category(a);
 const source=kind===0?a.auxiliary?.find(f=>f.key==="atlas"):a;
 if(!source?.fileId)throw Error("atlas");
 const url=media(project,source.fileId);
 const image=new Image();
 image.src=url;
 let start=0;
 let frames:Frame[]=[{rect:[0,0,a.width,a.height]}];
 if(kind===0){
   if(!a.metadataFileId)throw Error("metadata");
   const res=await requestApi(media(project,a.metadataFileId),{signal,redirect:"error",mode:"same-origin"});
   if(!res.ok)throw Error("metadata");
   const meta=await res.json();
   frames=meta.frames;
   if(!Array.isArray(frames)||frames.length!==8||
     frames.some(f=>typeof f?.yaw!=="number"||f.yaw<0||f.yaw>=360||f.yaw%45!==0)||
     new Set(frames.map(f=>f.yaw)).size!==8)throw Error("directions");
   start=frames.findIndex(f=>f.yaw===45);
 }else if(kind===2)frames=a.preview!.frames;
 await image.decode();
 signal.throwIfAborted();
 if(image.naturalWidth!==source.width||image.naturalHeight!==source.height)throw Error("dimensions");
 if(!frames.length||frames.length>1024||frames.some(f=>{
   if(!Array.isArray(f?.rect)||f.rect.length!==4||!f.rect.every(Number.isSafeInteger))return true;
   const [x,y,w,h]=f.rect as [number,number,number,number];
   return x<0||y<0||w<1||h<1||x+w>image.naturalWidth||y+h>image.naturalHeight||
     (kind===2&&f.durationMs!=null&&(!Number.isFinite(f.durationMs)||f.durationMs<=0));
 }))throw Error("frame");
 // Sample only frames shown in the inspector. Scene layers never need a palette.
 const palettes=new Map<number,string[]>();
 function colorsAt(index:number){
   let colors=palettes.get(index);
   if(!colors){
     colors=palette(image,frames[index]!);
     palettes.set(index,colors);
   }
   return colors;
 }
 return {image,frames,start,url,colorsAt};
}
export function useSheet(project:string,a?:Artifact){
 const atlas=a?.auxiliary?.find(f=>f.key==="atlas");
 const key=JSON.stringify([project,a?.assetId,a?.revisionId,a?.fileId,a?.width,a?.height,
   atlas?.fileId,atlas?.width,atlas?.height,a?.metadataFileId]);
 const [state,set]=useState<{key:string;sheet?:Sheet;failed?:boolean}>();
 const [refresh,retry]=useState(0);
 useEffect(()=>{
   if(!a)return;
   const controller=new AbortController();
   loadSheet(project,a,controller.signal).then(sheet=>{if(!controller.signal.aborted)set({key,sheet})},
     ()=>{if(!controller.signal.aborted)set({key,failed:true})});
   return ()=>controller.abort();
 },[key,refresh]);
 return {...(state?.key===key?state:{}),retry:()=>{set(undefined);retry(n=>n+1)}};
}
export function Cell({sheet,index,hero=false}:{sheet:Sheet;index:number;hero?:boolean}){
 const ref=useRef<HTMLCanvasElement>(null);
 useLayoutEffect(()=>{
   const c=ref.current!;
   const [x,y,w,h]=sheet.frames[index]!.rect as [number,number,number,number];
   c.width=w;c.height=h;
   c.getContext("2d")!.drawImage(sheet.image,x,y,w,h,0,0,w,h);
 },[sheet,index]);
 return <canvas className={hero?"ws-hero":""} ref={ref} data-frame={index}/>;
}

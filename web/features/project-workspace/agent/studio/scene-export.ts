import {requestApi} from "../../../../shared/api-client";
import {DownloadError} from "../../../../shared/assets/download-file";
import {media} from "../../project-shell";
import {loadSheet,type Artifact} from "./sheet";
import {matchesCurrent} from "./revision-files";

export type Placement={asset:string;revision:string;x:number;y:number;width:number;frame:number;flip:boolean;hidden:boolean};
export async function requireSceneRevision(base:string,project:string,a:Artifact,signal:AbortSignal){
 const result=await requestApi(base+"/assets/"+encodeURIComponent(a.assetId)+"/revisions",{signal,mode:"same-origin",redirect:"error"});
 if(!result.ok)throw new DownloadError(result.status);
 const {revisions}=await result.json();
 if(!Array.isArray(revisions)||!revisions.some(r=>r?.id===a.revisionId&&r.status==="approved"&&
   (r.projectId===undefined||r.projectId===project)&&(r.assetId===undefined||r.assetId===a.assetId)&&
   matchesCurrent(a,r)))throw Error("approval");
}
export async function exportScene<T extends Placement>(base:string,project:string,layers:T[],lookup:(p:T)=>Artifact|undefined,signal:AbortSignal){
 const scene=layers.filter(n=>!n.hidden);
 if(!scene.length)throw Error("empty");
 const decoded=new Map<string,ImageBitmap>();
 const requests=new Map<string,ReturnType<typeof loadSheet>>();
 try{
  const output=[];
  let pixels=0;
  for(const layer of scene){
   const a=lookup(layer);
   if(!a||a.assetId!==layer.asset||a.revisionId!==layer.revision)throw Error("stale");
   const id=layer.revision;
   if(!requests.has(id)){
    await requireSceneRevision(base,project,a,signal);
    requests.set(id,loadSheet(project,a,signal));
   }
   const sheet=(await requests.get(id))!;
   const rect=sheet.frames[layer.frame]?.rect as [number,number,number,number]|undefined;
   if(!rect)throw Error("frame");
   const file=a.modelFiles?a.auxiliary?.find(f=>f.key==="atlas")?.fileId:a.fileId;
   if(!file)throw Error("missing");
   if(!decoded.has(id)){
    pixels+=sheet.image.naturalWidth*sheet.image.naturalHeight;
    if(pixels>33554432)throw Error("budget");
    const res=await requestApi(media(project,file)+"/download?format=png",{signal,mode:"same-origin",redirect:"error"});
    if(!res.ok)throw new DownloadError(res.status);
    if(!res.headers.get("content-type")?.startsWith("image/png"))throw Error("unavailable");
    const bitmap=await createImageBitmap(await res.blob());
    decoded.set(id,bitmap);
    if(bitmap.width!==sheet.image.naturalWidth||bitmap.height!==sheet.image.naturalHeight)throw Error("dimensions");
   }
   const height=Math.max(1,Math.round(layer.width*rect[3]/rect[2]));
   output.push({layer,rect,height,img:decoded.get(id)!,x:Math.round(layer.x-layer.width/2),y:Math.round(layer.y-height/2)});
  }
  const left=Math.min(...output.map(o=>o.x)),top=Math.min(...output.map(o=>o.y));
  const w=Math.max(...output.map(o=>o.x+o.layer.width))-left,h=Math.max(...output.map(o=>o.y+o.height))-top;
  if(w*h>16777216||Math.max(w,h)>8192)throw Error("size");
  const c=document.createElement("canvas");c.width=w;c.height=h;
  const g=c.getContext("2d")!;g.imageSmoothingEnabled=false;
  for(const {layer,rect,height,img,x,y} of output){
   g.save();g.translate(x-left+(layer.flip?layer.width:0),y-top);if(layer.flip)g.scale(-1,1);
   g.drawImage(img,...rect,0,0,layer.width,height);g.restore();
  }
  const blob=await new Promise<Blob|null>(resolve=>c.toBlob(resolve,"image/png"));
  signal.throwIfAborted();if(!blob)throw Error("encode");
  const href=URL.createObjectURL(blob),link=document.createElement("a");
  link.download="PixelForge-scene.png";link.href=href;link.click();setTimeout(()=>URL.revokeObjectURL(href),30000);
 }finally{decoded.forEach(img=>img.close())}
}

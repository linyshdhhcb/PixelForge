import {api,post} from "../../../../shared/api-client";
import {media} from "../../project-shell";
import {pixels,type Box,type BufferRGBA} from "./pixels";
import type {SlotOutput} from "../../../../../src/contracts/asset-plan";

type Plan={id:string;state:string;sourceRevisionId:string;candidate?:{
 id:string;status:string;predecessorId:string;files:{mime:string;id:string;sha256:string}[]
}};

// Submit once. Subsequent requests only observe the plan returned for this edit.
export async function regionalPalette(url:string,project:string,a:SlotOutput,original:BufferRGBA,
 rect:Box,instruction:string,signal:AbortSignal,frame?:number){
 const [x,y,right,bottom]=rect;
 const region={x,y,width:right-x,height:bottom-y};
 const source=frame!==undefined&&a.preview?.kind==="animation"?a.preview.frames[frame]?.rect:undefined;
 if(frame!==undefined&&!source)throw Error("missing frame");
 const dx=source?.[0]??0,dy=source?.[1]??0;
 const path=url+"/revision-plans";
 const {id}=await post<{id:string}>(path,{sourceRevisionId:a.revisionId,instruction,region,...(frame===undefined?{}:{frames:[frame+1,frame+1]}),autoGenerate:true});
 const until=Date.now()+300000;
 while(Date.now()<until){
  signal.throwIfAborted();
  const {plans}=await api<{plans:Plan[]}>(path,{signal});
  const job=plans.find(p=>p.id===id&&p.sourceRevisionId===a.revisionId);
  if(!job||job.state==="failed"||job.state==="cancelled")throw Error("inactive");
  if(job.state==="succeeded"){
   const c=job.candidate;
   const file=c?.files.find(f=>f.mime==="image/png");
   if(!file||c?.status!=="candidate"||c.predecessorId!==a.revisionId)throw Error("stale");
   const res=await fetch(media(project,file.id),{signal,mode:"same-origin",redirect:"error"});
   if(!res.ok)throw Error("denied");
   const bytes=await res.arrayBuffer();
   const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),v=>v.toString(16).padStart(2,"0")).join("");
   if(hash!==file.sha256)throw Error("checksum");
   const data=pixels(new Uint8Array(bytes),a.width,a.height);
   let changes=0;
   for(let i=0;i<data.length;i++){
    if(data[i]===original[i])continue;
    const index=Math.floor(i/4),u=index%a.width,v=Math.floor(index/a.width);
    if(u<x+dx||u>=right+dx||v<y+dy||v>=bottom+dy||i%4===3||!original[index*4+3])throw Error("outside selection");
    changes++;
   }
   if(!changes)throw Error("unchanged");
   return {data,id:c.id};
  }
  await new Promise(resolve=>setTimeout(resolve,1500));
 }
 throw Error("timeout");
}
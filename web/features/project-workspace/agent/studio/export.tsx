import {useLayoutEffect,useRef,useState} from "react";
import {requestApi} from "../../../../shared/api-client";
import {DownloadError,downloadFile,downloadIssue} from "../../../../shared/assets/download-file";
import {WorkspaceIcon as Icon} from "../../../../shared/ui/workspace-icon";
import {media,useProjectWorkspace} from "../../project-shell";
import type {Artifact,Sheet} from "./sheet";

type Choice={title:string;file:string;format:string;name:string;rect?:number[]};
export function StudioExport({artifact:a,sheet,index,caption,version,status,close}:{artifact:Artifact;sheet:Sheet;index:number;caption:string;version:string;status?:string;close:()=>void}){
 const {projectId,t}=useProjectWorkspace();
 const ref=useRef<HTMLDialogElement>(null);
 const pending=useRef<AbortController|null>(null);
 const [choice,pick]=useState<string>();
 const [scale,setScale]=useState(1);
 const [busy,lock]=useState(false);
 const [failure,fail]=useState("");
 const frame=sheet.frames[index];
 const atlas=a.modelFiles?a.auxiliary?.find(f=>f.key==="atlas")?.fileId:a.fileId;
 const options:Choice[]=[];
 if(atlas&&frame&&sheet.url===media(projectId,atlas)){
   const title=a.modelFiles?t("当前方向 PNG","Current view PNG"):
     a.preview?.kind==="animation"?t("当前帧 PNG","Current frame PNG"):t("缩放 PNG","Scaled PNG");
   options.push({title,file:atlas,format:"png",name:"frame-"+(index+1)+".png",rect:frame.rect});
   if(sheet.frames.length>1)options.push({title:a.modelFiles?t("八向图 PNG","Eight views PNG"):t("完整序列图 PNG","Sprite sheet PNG"),file:atlas,format:"png",name:"atlas.png",rect:[0,0,sheet.image.naturalWidth,sheet.image.naturalHeight]});
 }
 options.push({title:a.modelFiles?t("封面 PNG","Cover PNG"):t("原图 PNG","Original PNG"),file:a.fileId,format:"png",name:"original.png"});
 if(a.preview?.kind==="animation"&&a.metadataFileId&&sheet.frames.length>1)
   options.push({title:t("动画 GIF","Animated GIF"),file:a.fileId,format:"gif",name:"animation.gif"});
 if(a.metadataFileId)options.push({title:t("元数据 JSON","Metadata JSON"),file:a.metadataFileId,format:"json",name:"metadata.json"});
 for(const model of a.modelFiles??[]){
   const type=model.format==="voxel-recipe"?"json":model.format;
   options.push({title:type==="json"?t("体素配方 JSON","Voxel recipe JSON"):type.toUpperCase(),file:model.fileId,format:type,name:type==="json"?"recipe.json":"model."+type});
   if(type==="glb")options.push({title:t("完整体素 ZIP","Voxel ZIP"),file:model.fileId,format:"voxel-zip",name:"voxel.zip"});
 }
 const current=choice===undefined?options[0]:options.find(o=>o.name===choice);
 const ready=!!(current&&frame&&atlas&&sheet.url===media(projectId,atlas));
 const extension=current?.name.split(".").pop()?.toUpperCase();
 useLayoutEffect(()=>{
   const node=ref.current!;node.showModal();
   return ()=>{pending.current?.abort();node.close()};
 },[projectId,a.revisionId]);
 async function download(){
   if(!current||!ready||pending.current)return;
   const controller=new AbortController();
   pending.current=controller;
   const {signal}=controller;
   lock(true);fail("");
   try{
     const url=media(projectId,current.file)+"/download?format="+current.format;
     const filename=a.revisionId+"-"+current.name;
     if(!current.rect)await downloadFile(url,filename,signal);
     else{
       const [x,y,w,h]=current.rect as [number,number,number,number];
       if(w*h*scale*scale>16777216||Math.max(w,h)*scale>8192)throw Error("size");
       const res=await requestApi(url,{signal,mode:"same-origin",redirect:"error"});
       if(!res.ok)throw new DownloadError(res.status);
       if(!res.headers.get("content-type")?.startsWith("image/png"))throw Error("unavailable");
       const bitmap=await createImageBitmap(await res.blob());
       const canvas=document.createElement("canvas");
       try{
         if(bitmap.width!==sheet.image.naturalWidth||bitmap.height!==sheet.image.naturalHeight)throw Error("dimensions");
         canvas.width=w*scale;canvas.height=h*scale;
         const g=canvas.getContext("2d")!;
         g.imageSmoothingEnabled=false;g.drawImage(bitmap,x,y,w,h,0,0,canvas.width,canvas.height);
       }finally{bitmap.close()}
       const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,"image/png"));
       signal.throwIfAborted();
       if(!blob)throw Error("encode");
       const link=document.createElement("a");
       link.href=URL.createObjectURL(blob);link.download=filename;document.body.append(link);
       link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(link.href),3000);
     }
     if(!signal.aborted)close();
   }catch(error){
     if(!signal.aborted)fail(downloadIssue(error,t)??(
       error instanceof Error&&error.message==="size"
         ?t("图片尺寸超限，请降低输出倍率或只导出当前帧。","Image too large. Reduce the scale or export only the current frame.")
         :t("下载失败，请重试或刷新项目后重新选择版本。","Download failed. Retry or refresh the project and select a revision again.")
     ));
   }
   finally{if(pending.current===controller)pending.current=null;if(!signal.aborted)lock(false)}
 }
 return <dialog ref={ref} className="ws-export" aria-label={t("导出素材","Export asset")} onCancel={e=>{e.preventDefault();close()}}>
 <div className="row"><b>{t("导出素材","Export asset")}</b><i/><button type="button" onClick={close} aria-label={t("关闭","Close")}><Icon name="close"/></button></div>
 <p style={{overflowWrap:"anywhere"}}>{a.title} · {version} {status} · {caption}</p>
 <select className="full" disabled={busy} value={current?.name??""} aria-label={t("文件格式","File format")} onChange={e=>{pick(e.target.value);fail("")}}>
 {!current&&<option value="" disabled>{t("请重新选择","Select again")}</option>}
 {options.map(o=><option value={o.name} key={o.name}>{o.title}</option>)}</select>
 {current?.rect&&<><label>{t("输出倍率","Scale")} · {current.rect[2]!*scale} × {current.rect[3]!*scale} px</label>
 <select aria-label={t("输出倍率","Scale")} className="full" disabled={busy} value={scale} onChange={e=>{setScale(+e.target.value);fail("")}}>{[1,2,4].map(s=><option value={s} key={s}>{s}×</option>)}</select></>}
 <p>{a.modelFiles?t("完整模型请下载单件体素 ZIP，项目包仅含封面。","Use the voxel ZIP for models. Project ZIP includes only the cover."):t("按所选版本下载","Download the selected revision")}</p>
 {!ready?<p role="alert">{t("预览或文件已变化，请重新选择版本。","The preview or file changed. Select the revision again.")}</p>:failure&&<p role="alert">{failure}</p>}
 <button type="button" className="ws-primary full" disabled={!ready||busy} onClick={download}>{busy?t("下载中…","Downloading…"):t("下载 ","Download ")+(extension??"")}</button>
 </dialog>
}

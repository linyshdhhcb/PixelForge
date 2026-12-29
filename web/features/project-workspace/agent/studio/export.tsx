import { formatMessage } from "../../../../shared/i18n/locale";
import {useLayoutEffect,useRef,useState} from "react";
import {requestApi} from "../../../../shared/api-client";
import {DownloadError,downloadFile,downloadIssue} from "../../../../shared/assets/download-file";
import {DeliveryDetails,formatBytes} from "../../../../shared/assets/delivery-details";
import {WorkspaceIcon as Icon} from "../../../../shared/ui/workspace-icon";
import {media,useProjectWorkspace} from "../../project-shell";
import {animationClock} from "../../../../../src/lib/media/animation-clock";
import {animationFitsPixelBudget,ANIMATION_PIXEL_BUDGET} from "../../../../../src/lib/media/animation-budget";
import {VOXEL_MODEL_FORMATS} from "../../../../../src/contracts/voxel";
import type {Artifact,Sheet} from "./sheet";

type Choice={title:string;file:string;format:string;name:string;rect?:number[];bytes?:number};
type Translate=(cn:string,en:string)=>string;
function gifIssue(a:Artifact,sheet:Sheet,t:Translate){
 const {frames}=sheet;
 if(!a.metadataFileId||frames.length<2)
   return t("GIF 需要至少两帧和时序元数据。可下载序列图。","GIF needs two or more frames and timing metadata. Use the sheet instead.");
 const [, ,w,h]=frames[0]!.rect;
 if(frames.some(f=>f.rect[2]!==w||f.rect[3]!==h))
   return t("各帧尺寸不同，无法导出 GIF。请下载序列图。","GIF needs equal frame sizes. Download the sheet instead.");
 if(!animationFitsPixelBudget(w!,h!,frames.length)||!animationFitsPixelBudget(a.width,a.height)||
   (a.metadataBytes??0)>ANIMATION_PIXEL_BUDGET)
   return t("动画超出 GIF 转换上限。请下载 PNG 和 JSON。","GIF conversion limit exceeded. Download PNG and JSON.");
 try{
   const {shortFrame}=animationClock(frames.map(f=>f.durationMs??100));
   if(shortFrame>=0)return formatMessage(t("第 {0} 帧不足 10 ms。请下载 PNG 和 JSON 保留时序。", "Frame {0} is shorter than 10 ms. Use PNG and JSON to preserve timing."), shortFrame+1);
 }catch{return t("帧时长无效，请检查时序元数据。","Invalid frame duration. Check the timing metadata.")}
}

export function StudioExport({artifact:a,sheet,index,caption,version,status,close}:{artifact:Artifact;sheet:Sheet;index:number;caption:string;version:string;status?:string;close:()=>void}){
 const {projectId,t,locale,localTools}=useProjectWorkspace();
 const ref=useRef<HTMLDialogElement>(null);
 const pending=useRef<AbortController|null>(null);
 const [choice,pick]=useState<string>();
 const [scale,setScale]=useState(1);
 const [busy,lock]=useState(false);
 const [failure,fail]=useState("");
 const frame=sheet.frames[index];
 const source=a.modelFiles?a.auxiliary?.find(f=>f.key==="atlas"):a;
 const atlas=source?.fileId;
 const voxelFiles=a.modelFiles&&[a.fileId,atlas,a.metadataFileId,...a.modelFiles.map(f=>f.fileId)];
 const complete=!a.modelFiles||!!(voxelFiles?.every(Boolean)&&new Set(voxelFiles).size===6&&a.modelFiles.length===3&&
   VOXEL_MODEL_FORMATS.every(format=>a.modelFiles!.some(file=>file.format===format)));
 const gifWarning=a.preview?.kind==="animation"?gifIssue(a,sheet,t):undefined;
 const blocked=a.modelFiles&&!localTools?t("请在本地工作台下载体素文件。","Open the local workspace to download voxel files."):
   !complete?t("体素文件不完整，请重新选择已采用的版本。","Incomplete voxel files. Select an approved revision."):
   !a.fileId||!frame||!atlas||sheet.url!==media(projectId,atlas)||
   sheet.image.naturalWidth!==source.width||sheet.image.naturalHeight!==source.height
     ?t("预览或文件已变化，请重新选择版本。","The preview or file changed. Select the revision again."):"";
 const options:Choice[]=[];
 if(!blocked&&atlas&&frame){
   const title=a.modelFiles?t("当前方向 PNG","Current view PNG"):
     a.preview?.kind==="animation"?t("当前帧 PNG","Current frame PNG"):t("缩放 PNG","Scaled PNG");
   options.push({title,file:atlas,format:"png",name:"frame-"+(index+1)+".png",rect:frame.rect,bytes:source.bytes});
   if(sheet.frames.length>1)options.push({title:a.modelFiles?t("八向图 PNG","Eight views PNG"):t("完整序列图 PNG","Sprite sheet PNG"),file:atlas,format:"png",name:"atlas.png",rect:[0,0,sheet.image.naturalWidth,sheet.image.naturalHeight],bytes:source.bytes});
 options.push({title:a.modelFiles?t("封面 PNG","Cover PNG"):t("原图 PNG","Original PNG"),file:a.fileId,format:"png",name:"original.png",bytes:a.bytes});
 if(a.preview?.kind==="animation"&&!gifWarning)
   options.push({title:t("动画 GIF","Animated GIF"),file:a.fileId,format:"gif",name:"animation.gif"});
 if(a.metadataFileId)options.push({title:t("元数据 JSON","Metadata JSON"),file:a.metadataFileId,format:"json",name:"metadata.json",bytes:a.metadataBytes});
 for(const model of a.modelFiles??[]){
   const type=model.format==="voxel-recipe"?"json":model.format;
   options.push({title:type==="json"?t("体素配方 JSON","Voxel recipe JSON"):type.toUpperCase(),file:model.fileId,format:type,name:type==="json"?"recipe.json":"model."+type,bytes:model.bytes});
   if(type==="glb")options.unshift({title:t("完整体素 ZIP","Voxel ZIP"),file:model.fileId,format:"voxel-zip",name:"voxel.zip"});
 }
 }
 const current=choice===undefined?options[0]:options.find(o=>o.name===choice);
 const width=current?.rect&&current.rect[2]!*scale;
 const height=current?.rect&&current.rect[3]!*scale;
 const sizeIssue=width&&height&&(width*height>16777216||Math.max(width,height)>8192)
   ?t("图片尺寸超限，请降低输出倍率或只导出当前帧。","Image too large. Reduce the scale or export only the current frame."):"";
 const ready=!!(current&&!blocked&&!sizeIssue);
 const extension=current?.name.split(".").pop()?.toUpperCase();
 const filename=current?a.revisionId+"-"+current.name:"";
 const derived=current?.rect||current?.format==="gif"||current?.format==="voxel-zip";
 const rows=[
   {label:t("文件名","Filename"),value:filename},
   {label:t("文件大小","File size"),value:derived?t("导出后可知","Known after export"):formatBytes(current?.bytes, locale)},
 ];
 if(current?.rect&&current.bytes!==undefined)rows.push({label:t("源文件大小","Source size"),value:formatBytes(current.bytes, locale)});
 if(a.preview?.kind==="animation"&&frame&&current?.name.startsWith("frame-"))
   rows.push({label:t("帧时长","Duration"),value:(frame.durationMs??100)+" ms"});
 if(current?.name==="original.png")rows.push({label:t("尺寸","Size"),value:a.width+" × "+a.height+" px"});
 if(current?.format==="gif"||current?.name==="atlas.png")
   rows.push({label:a.modelFiles?t("方向数","Views"):t("帧数","Frames"),value:String(sheet.frames.length)});
 const note=a.modelFiles?t("单件体素 ZIP 含 VOX、GLB、配方和八向图。模型为静态，项目包仅含封面。",
   "The voxel ZIP contains VOX, GLB, a recipe and eight views. The model is static. Project ZIPs only include the cover."):
   gifWarning||(current?.format==="gif"?t("GIF 以 10 ms 为单位计时。保留原始时序请另存 PNG 和 JSON。",
     "GIF timing is rounded to 10 ms. Use PNG and JSON for exact timing."):undefined);
 useLayoutEffect(()=>{
   const node=ref.current!;
   const trigger=node.closest(".pf-studio-lab")?.querySelector<HTMLButtonElement>(".ws-bar .ws-primary");
   node.showModal();
   return ()=>{pending.current?.abort();node.close();trigger?.focus({preventScroll:true})};
 },[projectId,a.revisionId]);
 useLayoutEffect(()=>{
   lock(false);fail("");
   return ()=>{pending.current?.abort();pending.current=null};
 },[current?.file,current?.name,scale,sheet,index]);
 async function download(){
   if(!current||!ready||pending.current)return;
   const controller=new AbortController();
   pending.current=controller;
   const {signal}=controller;
   lock(true);fail("");
   try{
     const url=media(projectId,current.file)+"/download?format="+current.format;
     if(!current.rect)await downloadFile(url,filename,signal);
     else{
       const [x,y,w,h]=current.rect as [number,number,number,number];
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
     if(!signal.aborted)fail(downloadIssue(error,t)??
       t("下载失败，请重试或刷新项目后重新选择版本。","Download failed. Retry or refresh the project and select a revision again."));
   }
   finally{if(pending.current===controller)pending.current=null;if(!signal.aborted)lock(false)}
 }
 return <dialog ref={ref} className="ws-export" style={{maxHeight:"90dvh",overflow:"auto",padding:"clamp(14px,4vw,22px)"}}
   aria-label={t("导出素材","Export asset")} onCancel={e=>{e.preventDefault();close()}}>
 <div className="row"><b>{t("导出素材","Export asset")}</b><i/><button type="button" onClick={close} aria-label={t("关闭","Close")}><Icon name="close"/></button></div>
 <p style={{overflowWrap:"anywhere"}}>{a.title} · {version} {status} · {caption}</p>
 <select className="full" disabled={!options.length} value={current?.name??""} aria-label={t("文件格式","File format")} onChange={e=>pick(e.target.value)}>
 {!current&&<option value="" disabled>{t("请重新选择","Select again")}</option>}
 {options.map(o=><option value={o.name} key={o.name}>{o.title}</option>)}</select>
 {current?.rect&&<><label>{t("输出倍率","Scale")} · {current.rect[2]!*scale} × {current.rect[3]!*scale} px</label>
 <select aria-label={t("输出倍率","Scale")} className="full" value={scale} onChange={e=>setScale(+e.target.value)}>{[1,2,4].map(s=><option value={s} key={s}>{s}×</option>)}</select></>}
 {current&&<DeliveryDetails locale={locale} rows={rows} note={note}/>}
 {(blocked||sizeIssue||failure)&&<p role="alert">{blocked||sizeIssue||failure}</p>}
 <button type="button" className="ws-primary full" disabled={!ready||busy} onClick={download}>{busy?t("下载中…","Downloading…"):t("下载 ","Download ")+(extension??"")}</button>
 </dialog>
}

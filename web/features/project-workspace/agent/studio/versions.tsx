import {VoxelEdit, type VoxelAction} from "./voxel-edit";
import {matchesCommand} from "../../../../shared/i18n/locale";
import type {Thread} from "../edit-thread";
import {useEffect,useLayoutEffect,useMemo,useRef,useState} from "react";
import {post} from "../../../../shared/api-client";
import {useProjectWorkspace} from "../../project-shell";
import {useRemote} from "../../workspace-ui";
import type {Artifact} from "./sheet";
import {matchesCurrent} from "./revision-files";
import {VOXEL_FILES,VOXEL_MODEL_FORMATS} from "../../../../../src/contracts/voxel";

type FileRef={fileKey:string;id:string;sha256:string;bytes:number;mime:string;metadata?:{width?:number;height?:number}};
type Revision={number:number;status:string;id:string;assetId?:string;projectId?:string;predecessorId?:string;files?:FileRef[];
 technicalReport?:{raster?:{width?:number;height?:number;preview?:Artifact["preview"]};
   workspaceEdit?:{strategy?:string;output?:{preview?:Artifact["preview"]}}}};

function projectRevision(a:Artifact,r:Revision):Artifact|undefined{
 // File IDs, sidecars and animation rectangles all belong to the displayed revision.
 if(!Array.isArray(r.files))return;
 const find=(key:string,mime:string)=>r.files?.find(f=>f.fileKey===key&&f.id&&f.mime===mime);
 const file=find("prop","image/png");
 const metadata=find("metadata","application/json");
 const raster=r.technicalReport?.raster;
 const width=file?.metadata?.width??raster?.width;
 const height=file?.metadata?.height??raster?.height;
 if(!file||!width||!height)return;
 const preview=r.technicalReport?.workspaceEdit?.output?.preview??raster?.preview;
 if(a.preview?.kind==="animation"&&preview?.kind!=="animation")return;
 const ref=(f:FileRef)=>({fileId:f.id,sha256:f.sha256,bytes:f.bytes});
 const artifact:Artifact={assetId:a.assetId,title:a.title,revisionId:r.id,...ref(file),width,height,preview,
   metadataFileId:metadata?.id,metadataSha256:metadata?.sha256,metadataBytes:metadata?.bytes};
 if(a.modelFiles){
   const atlas=find("atlas","image/png");
   if(!metadata||!atlas?.metadata?.width||!atlas.metadata.height)return;
   artifact.auxiliary=[{key:"atlas",...ref(atlas),width:atlas.metadata.width,height:atlas.metadata.height}];
   artifact.modelFiles=[];
   for(const format of VOXEL_MODEL_FORMATS){
     const spec=VOXEL_FILES[format];
     const model=find(spec.key,spec.mime);
     if(!model)return;
     artifact.modelFiles.push({format,...ref(model)});
   }
 }
 return artifact;
}
export function useStudioVersions(a:Artifact|undefined,thread:Thread){
 const {base,projectId,t,refresh,localTools,offline,summary}=useProjectWorkspace();
 const path=a?base+"/assets/"+encodeURIComponent(a.assetId):null;
 const [reload,tick]=useState(0);
 const [view,setView]=useState<{path:string;id:string;compare?:boolean}>();
 const [issue,warn]=useState("");
 const [saving,save]=useState(false);
 const [request,open]=useState<{id:string;text:string;action:VoxelAction}>();
 const guard=useRef(false);
 const {data,error}=useRemote<{revisions:Revision[]}>(path?path+"/revisions":null,reload);
 // A → B → A must not accept the first visit's pending review or edit.
 const scope=useMemo(()=>({path,id:a?.revisionId}),[path,a?.revisionId]);
 const live=useRef<typeof scope|null>(null);
 useLayoutEffect(()=>{
   live.current=scope;
   guard.current=false;save(false);warn("");open(undefined);setView(undefined);
   // Adopting a pixel edit changes the active revision without changing the asset URL.
   if(a&&data&&!data.revisions.some(r=>r.id===a.revisionId&&r.status==="approved"))tick(n=>n+1);
   return ()=>{live.current=null};
 },[scope]);
 const layered=!!(thread.data?.enabled&&thread.active?.editable&&thread.active.id===a?.revisionId);
 useEffect(()=>{
   if(layered&&path&&thread.selected?.status==="candidate"){
     tick(n=>n+1);
     setView({path,id:thread.selected.id});
   }
 },[path,thread.selected?.id,layered]);
 const all=(data?.revisions??[]).filter(r=>(!r.assetId||r.assetId===a?.assetId)&&(!r.projectId||r.projectId===projectId)&&
   (r.status==="approved"||(r.status==="candidate"&&r.predecessorId===a?.revisionId&&
     (r.technicalReport?.workspaceEdit?.strategy?.startsWith("studio-")||r.technicalReport?.workspaceEdit?.strategy==="pixel-animation"||r.id===thread.selected?.id))))
   .sort((l,r)=>l.number-r.number);
 const current=all.find(r=>r.id===a?.revisionId&&r.status==="approved");
 const verified=!!(a&&current&&!error&&matchesCurrent(a,current));
 const target=view?.path===path?view:undefined;
 const selected=target?all.find(r=>r.id===target.id):current;
 const original=all.find(r=>r.status==="approved");
 const compare=!!(target?.compare&&selected&&original&&selected!==original);
 const visible=compare?original:selected;
 const artifact=target&&(!visible||error)?undefined:
   a&&visible&&visible.id!==a.revisionId?projectRevision(a,visible):a;
 const unavailable=target&&!artifact?t("所选版本或文件不可用，重试","Selected revision or file unavailable. Retry"):undefined;
 const canWrite=!!(artifact&&verified&&localTools&&!offline&&!summary?.running&&!saving&&!thread.working);
 const editable=canWrite&&!compare&&visible===current;
 const canExport=!!(artifact&&visible?.status==="approved"&&!error&&(visible!==current||verified));
 function retry(){tick(n=>n+1)}
 function choose(id:string,compare=false){if(path){setView({path,id,compare});warn("")}}
 async function modify(text:string){
   if(!editable||!path||!a||guard.current)throw Error("readonly");
   const action=matchesCommand(text,"Amber")||/^(暖橙|暖橙色|amber)$/i.test(text)?"amber":
     matchesCommand(text,"Ice blue")||/^(冰蓝|冰蓝色|ice blue)$/i.test(text)?"ice":
     matchesCommand(text,"Flip")||/^(水平镜像|镜像|flip)$/i.test(text)?"mirror":null;
   if(a.modelFiles){
     const operation=action??(matchesCommand(text,"Voxel slices")||/体素切片|voxel slices/i.test(text)?"slices":
       /镜像|flip/i.test(text)?"mirror":/冰蓝|蓝色|ice blue/i.test(text)?"ice":/暖橙|橙色|amber/i.test(text)?"amber":null);
     if(!operation)throw Error("unsupported");
     open({id:a.revisionId,text,action:operation});
     return;
   }
   if(layered){
     if(thread.selected?.id!==current?.id)throw Error("readonly");
     await thread.submit(text);
     return;
   }
   if(!action)throw Error("unsupported");
   guard.current=true;save(true);
   try{
     const candidate=await post<{id:string}>(path+"/studio-edits",{sourceRevisionId:a.revisionId,action});
     if(live.current===scope){choose(candidate.id);retry()}
   }finally{if(live.current===scope){guard.current=false;save(false)}}
 }
 async function adopt(){
   if(!path||!visible||!a||!canWrite||guard.current||compare)return;
   guard.current=true;save(true);
   try{
     if(layered&&thread.selected?.id===visible.id&&visible.status==="candidate"){
       await thread.adopt(thread.selected);return;
     }
     await post(path+"/reviews",{revisionId:visible.id,expectedActiveRevisionId:a.revisionId,
       decision:visible.status==="candidate"?"approve":"promote"});
     if(live.current===scope){refresh();warn("")}
   }catch{if(live.current===scope)warn(t("采用失败，请刷新核对活动版本","Refresh to verify the active revision"))}
   finally{if(live.current===scope){guard.current=false;save(false)}}
 }
 const version=visible?"V"+visible.number:undefined;
 const label=(r:Revision)=>r.status==="candidate"?t("候选","Draft"):r===current?t("已采用","Active"):t("历史","History");
 const status=visible?(compare?t("原版对照","Original"):label(visible)):undefined;
 const versions=<>
   {all.length>0&&<select aria-label={t("版本记录","Versions")} disabled={saving} value={selected?.id??""} onChange={e=>choose(e.target.value)}>
   {!selected&&<option value="" disabled>{t("请重新选择","Select again")}</option>}
   {all.map(r=><option key={r.id} value={r.id}>V{r.number} {label(r)}</option>)}</select>}
   {a&&(error||data)&&!verified&&<div role="status">
     <small>{t("无法核对当前版本或文件，仅供预览。","Couldn’t verify the active revision or its files. Preview only.")}</small>
     <button type="button" onClick={retry}>{t("重新加载版本","Reload versions")}</button>
   </div>}
 </>;
 const review=artifact&&visible&&visible!==current&&!compare&&<button className="ws-primary" disabled={!canWrite} onClick={adopt}>
 {visible.status==="candidate"?t("采用候选","Approve"):t("恢复版本","Restore")} {version}</button>;
 const popup=a&&a.revisionId===request?.id?<VoxelEdit a={a} action={request.action} instruction={request.text} close={()=>open(undefined)}
   done={()=>{if(live.current===scope){open(undefined);refresh()}}}/>:null;
 return {popup,artifact,editable,modify,version,versions,review,issue,compare,layered,canExport,status,unavailable,retry,
   candidate:visible?.status==="candidate",
   onCompare:original&&selected&&selected!==original?((value:boolean)=>choose(selected.id,value)):undefined};
}

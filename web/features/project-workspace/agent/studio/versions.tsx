import {VoxelEdit} from "./voxel-edit";
import type {Thread} from "../edit-thread";
import {useEffect,useRef,useState} from "react";
import {post} from "../../../../shared/api-client";
import {useProjectWorkspace} from "../../project-shell";
import {useRemote} from "../../workspace-ui";
import type {Artifact} from "./sheet";

type FileRef={fileKey:string;id:string;sha256:string;bytes:number};
type Revision={number:number;status:string;id:string;predecessorId?:string;files:FileRef[];
 technicalReport?:{workspaceEdit?:{strategy?:string;output?:{preview?:Artifact["preview"]}}}};
function projectRevision(a:Artifact,r:Revision){
 const file=r.files.find(f=>f.fileKey==="prop");
 const metadata=r.files.find(f=>f.fileKey==="metadata");
 if(!file)return;
 if(a.modelFiles&&["glb-model","vox-source","voxel-recipe",...(a.auxiliary??[]).map(f=>f.key)].some(k=>!r.files.some(f=>f.fileKey===k&&f.id)))return;
 const ref=(key:string)=>{
   const f=r.files.find(x=>x.fileKey===key);
   if(!f)throw Error("Missing version file");
   return {fileId:f.id,sha256:f.sha256,bytes:f.bytes};
 };
 const voxel=a.modelFiles?{
   modelFiles:a.modelFiles.map(f=>({...f,...ref(f.format==="glb"?"glb-model":f.format==="vox"?"vox-source":"voxel-recipe")})),
   auxiliary:a.auxiliary?.map(f=>({...f,...ref(f.key)}))
 }:{};
 return {...a,...voxel,revisionId:r.id,fileId:file.id,sha256:file.sha256,bytes:file.bytes,
   metadataFileId:metadata?.id,preview:r.technicalReport?.workspaceEdit?.output?.preview??a.preview};
}
export function useStudioVersions(a:Artifact|undefined,thread:Thread){
 const {base,t,refresh,localTools,offline,summary}=useProjectWorkspace();
 const path=a?base+"/assets/"+encodeURIComponent(a.assetId):null;
 const [reload,tick]=useState(0);
 const [view,setView]=useState<{path:string;id:string;compare?:boolean}>();
 const [issue,warn]=useState("");
 const [saving,save]=useState(false);
 const [request,open]=useState<{id:string;text:string}>();
 const guard=useRef(false);
 const {data}=useRemote<{revisions:Revision[]}>(path?path+"/revisions":null,reload);
 const layered=!!(thread.data?.enabled&&thread.active?.editable&&thread.active.id===a?.revisionId);
 useEffect(()=>{
   if(layered&&path&&thread.selected?.status==="candidate"){
     tick(n=>n+1);
     setView({path,id:thread.selected.id});
   }
 },[path,thread.selected?.id,layered]);
 const all=(data?.revisions??[]).filter(r=>r.status==="approved"||
   (r.status==="candidate"&&r.predecessorId===a?.revisionId&&(r.technicalReport?.workspaceEdit?.strategy?.startsWith("studio-")||r.id===thread.selected?.id)))
   .sort((l,r)=>l.number-r.number);
 const current=all.find(r=>r.id===a?.revisionId);
 const selected=(view?.path===path&&all.find(r=>r.id===view?.id))||current;
 const compare=!!(view?.path===path&&view?.compare&&selected&&selected!==all[0]);
 const visible=compare?all[0]:selected;
 const artifact=a&&visible&&visible.id!==a.revisionId?projectRevision(a,visible):a;
 const canWrite=localTools&&!offline&&!summary?.running&&!saving&&!thread.working;
 const editable=!!(a&&canWrite&&current&&visible===current);
 function choose(id:string,compare=false){if(path){setView({path,id,compare});warn("")}}
 async function modify(text:string){
   if(!editable||!path||!a||guard.current)throw Error("readonly");
   if(a.modelFiles){
     if(!/暖橙|橙色|冰蓝|蓝色|镜像|amber|ice blue|flip|体素切片|voxel slices/i.test(text))throw Error("unsupported");
     open({id:a.revisionId,text});
     return;
   }
   if(layered){
     if(thread.selected?.id!==current?.id)throw Error("readonly");
     await thread.submit(text);
     return;
   }
   const action=/^(暖橙|暖橙色|amber)$/i.test(text)?"amber":/^(冰蓝|冰蓝色|ice blue)$/i.test(text)?"ice":
     /^(水平镜像|镜像|flip)$/i.test(text)?"mirror":null;
   if(!action)throw Error("unsupported");
   guard.current=true;save(true);
   try{
     const candidate=await post<{id:string}>(path+"/studio-edits",{sourceRevisionId:a.revisionId,action});
     choose(candidate.id);tick(n=>n+1);
   }finally{guard.current=false;save(false)}
 }
 async function adopt(){
   if(!path||!visible||!a||!canWrite||guard.current||compare)return;
   guard.current=true;save(true);
   try{
     if(layered&&thread.selected?.id===visible.id&&visible.status==="candidate"){
       await thread.adopt(thread.selected);tick(n=>n+1);return;
     }
     await post(path+"/reviews",{revisionId:visible.id,expectedActiveRevisionId:a.revisionId,
       decision:visible.status==="candidate"?"approve":"promote"});
     refresh();tick(n=>n+1);warn("");
   }catch{warn(t("采用失败，请刷新核对活动版本","Refresh to verify the active revision"))}
   finally{guard.current=false;save(false)}
 }
 const version=visible?"V"+visible.number:undefined;
 const versions=selected&&<select aria-label={t("版本记录","Versions")} value={selected.id} onChange={e=>choose(e.target.value)}>
 {all.map(r=><option key={r.id} value={r.id}>V{r.number}{r.status==="candidate"?t(" 候选"," Draft"):""}</option>)}</select>;
 const review=visible&&visible!==current&&!compare&&<button className="ws-primary" disabled={!canWrite} onClick={adopt}>
 {visible.status==="candidate"?t("采用候选","Approve"):t("恢复版本","Restore")} {version}</button>;
 const popup=a&&a.revisionId===request?.id?<VoxelEdit a={a} instruction={request.text} close={()=>open(undefined)}
   done={id=>{open(undefined);choose(id);tick(n=>n+1);refresh()}}/>:null;
 return {popup,artifact,editable,modify,version,versions,review,issue,compare,candidate:visible?.status==="candidate",
   onCompare:selected&&selected!==all[0]?((value:boolean)=>choose(selected.id,value)):undefined};
}

import {useEffect,useRef,useState} from "react";
import {useSearchParams} from "next/navigation";
import {useProjectWorkspace} from "../../project-shell";
import {useRemote} from "../../workspace-ui";
import {useAutomaticCreation} from "../../../projects/automatic-creation";
import {useVoxelAvailability} from "../../../projects/voxel-options";
import {WorkspaceIcon as Icon} from "../../../../shared/ui/workspace-icon";
import {poll,type Status} from "../../creation/creation-progress";
import type {StudioItem} from "./layout";

export function useStudioPrompt(item:StudioItem|undefined,missing=false,edit:{editable:boolean;modify:(text:string)=>Promise<void>;artifact?:{revisionId:string}},drafts:Map<string,string>,switching:boolean){
 const {projectId,t,locale,summary,base,localTools,offline,refresh}=useProjectWorkspace();
 const query=useSearchParams();
 const id=query.get("creationId");
 const [busy,setBusy]=useState(false);
 const [problem,report]=useState("");
 const [kind,setKind]=useState(1);
 const [newFor,setNew]=useState<string>();
 const [,redraw]=useState(0);
 const field=useRef<HTMLTextAreaElement>(null);
 const creating=!item||newFor===item.id;
 const type=creating?kind:item.type;
 const editKey=JSON.stringify([projectId,"edit",item?.id,edit.artifact?.revisionId]);
 const key=creating?JSON.stringify([projectId,"new",type]):editKey;
 const draft=drafts.get(key)??"";
 function setDraft(text:string,target=key){
   if(text)drafts.set(target,text);else drafts.delete(target);
   redraw(n=>n+1);
 }
 const voxel=useVoxelAvailability(localTools);
 const {data,error}=useRemote<Status>(id?base+"/jobs/"+encodeURIComponent(id):null,0,poll);
 const job=data?.job.request?.type==="workspace-creation/1"?data.job:undefined;
 const result=job?.state==="succeeded"?job.result:undefined;
 const stopped=!!data&&!poll(data)&&!result;
 const origin=useRef<string|null>(null);
 const [ready,setReady]=useState(false);
 const setScope=(values:Record<string,string>,clear=false)=>{
   const url=new URL(location.href);
   if(clear)url.search=new URLSearchParams({workbench:"canvas",layout:"studio"}).toString();
   url.searchParams.delete("creationId");
   for(const [k,v] of Object.entries(values))url.searchParams.set(k,v);
   window.history.replaceState(null,"",url);
 };
 function view(){
   if(!result)return;
   setScope(result.batchId?{batchId:result.batchId}:{planId:result.planId},true);
   setNew(undefined);setReady(false);refresh();
 }
 useEffect(()=>{
   if(!id||!result)return;
   if(origin.current!==null&&origin.current!==(item?.id??""))setReady(true);
   else view();
 },[id,result?.planId]);
 const create=useAutomaticCreation(projectId,true,receipt=>{
   if(!receipt.creationId)throw Error("missing_receipt");
   setScope({creationId:receipt.creationId});
 });
 const disabled=switching||!localTools||offline||missing||!!summary?.running||!!id||busy||(!creating&&!edit.editable)||(type===0&&!voxel);
 const lock=useRef(false);
 const send=async()=>{
   if(disabled||lock.current||!draft.trim())return;
   lock.current=true;setBusy(true);report("");origin.current=item?.id??"";
   const hint=type===2?t("单件逐帧动画精灵。","One animated sprite clip."):type===1?t("单件静态二维精灵。","One static 2D sprite."):"";
   try{
     if(!creating)await edit.modify(draft.trim());
     else await create({prompt:hint+draft.trim(),locale,productionMode:"agent",
       ...(type===0?{voxel:{grid:48,cellPx:128}}:{requestedForm:type===2?"clip":"still"})});
     setDraft("");
   }catch(e){report(!creating?(e instanceof Error&&e.message==="unsupported"?t("支持暖橙、冰蓝或镜像。其他修改请用经典版。","Use Amber, Ice blue or Flip."):t("修改未完成，请核对版本和素材限制","Check version and asset restrictions")):t("提交未确认，请检查任务记录。相同需求重试沿用原提交编号。","Check job history before retrying the same request."))}
   finally{setBusy(false);lock.current=false}
 };
 const samples=[t("生成一栋青瓦小屋","Create a cottage"),t("生成金色宝箱","Create a treasure chest"),t("生成火苗循环动画","Create a looping flame")];
 const start=(next?:number)=>{setNew(item?.id);setKind(next??item?.type??kind);report("");requestAnimationFrame(()=>field.current?.focus())};
 const message=problem||(error?t("连接中断，正在核对原任务","Checking the existing job"):stopped?
   t("任务已停止","Task stopped")+" · "+(job?.error?.code??job?.state??""):
   ready?t("计划已就绪","Plan ready"):id?t("正在准备生成…","Preparing…"):summary?.running?t("正在生成…","Generating…"):
   busy?t("正在提交…","Submitting…"):!localTools||offline?t("只读","Read only"):type===0&&!voxel?t("本机未启用体素","Voxel unavailable"):"");
 const status=message?<div className="ws-notice" role="status">{message}
 {ready&&<button onClick={view}>{t("查看","View")}</button>}
 {stopped&&<button onClick={()=>setScope({})}>{t("关闭","Dismiss")}</button>}
 {problem&&<button onClick={()=>report("")}>×</button>}</div>:null;
 const dock=<footer>
 <div className="row">
 {item&&<button className={"ws-target"+(!creating?" active":"")} title={item.name} onClick={()=>setNew(undefined)}>{t("修改 · ","Edit · ")+item.name}</button>}
 <button className={creating?"active":""} onClick={()=>start()}>＋ {t("新建","New")}</button><i/>
 <select aria-label={t("素材类型","Type")} disabled={!creating||busy} value={type} onChange={e=>setKind(Number(e.target.value))}>
 {[t("3D 体素","3D voxel"),t("2D 精灵","2D sprite"),t("动画","Animation")].map((s,i)=><option key={i} value={i}>{s}</option>)}</select></div>
 <textarea ref={field} aria-label={t("创作需求","Prompt")} value={draft} disabled={busy||switching} onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{
   if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send()}
 }} placeholder={creating?t("描述新素材，试试下方示例…","Describe your asset…"):edit.editable?t("输入暖橙、冰蓝或镜像，生成候选版本","Type Amber, Ice blue or Flip"):t("当前版本只读，可新建素材","Read only. Create a new asset.")}/>
 <div className="row">{creating&&<button className="tile" onClick={()=>{setDraft(samples[type]!);field.current?.focus()}}><Icon name="sparkles"/>{samples[type]}</button>}<i/>
 <small>{type===0&&creating?"48³ · 128px":""}</small>
 <button className="ws-primary" onClick={send} disabled={disabled||!draft.trim()}>{creating?t("生成 ↑","Create ↑"):t("修改 ↑","Edit ↑")}</button></div>
 </footer>;
 const quick=(text:string)=>{
   setNew(undefined);
   setDraft(text,editKey);
   requestAnimationFrame(()=>field.current?.focus());
 };
 return {dock,status,start,quick,finish:()=>setNew(undefined)};
}

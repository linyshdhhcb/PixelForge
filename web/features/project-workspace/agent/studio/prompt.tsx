import { planLocale } from "../../../../shared/i18n/locale";
import {useEffect,useId,useMemo,useRef,useState} from "react";
import {useSearchParams} from "next/navigation";
import {useProjectWorkspace} from "../../project-shell";
import {useRemote} from "../../workspace-ui";
import {useAutomaticCreation} from "../../../projects/automatic-creation";
import {useVoxelAvailability} from "../../../projects/voxel-options";
import {WorkspaceIcon as Icon} from "../../../../shared/ui/workspace-icon";
import {ApiError} from "../../../../shared/api-client";
import {poll,type Status} from "../../creation/creation-progress";
import {launchSummary} from "../../../home/launch-summary";
import type {StudioItem} from "./layout";
import type {useStudioVersions} from "./versions";
import {creationGuidance,modeConflict,rejectionMessage,studioPrompt,type Rejection} from "./prompt-intent";
import "./prompt.css";

type InterruptedDraft={kind:number;resolution:string;text:string;locale:"zh-CN"|"en";hintVersion?:2};
type PromptIssue=""|"unsupported"|"modify"|"unconfirmed"|"storage"|Rejection;
function readInterrupted(key:string):InterruptedDraft|undefined{
 try{
   const value=JSON.parse(sessionStorage.getItem(key)??"null");
   if(value&&[0,1,2].includes(value.kind)&&["32","48"].includes(value.resolution)
      &&["zh-CN","en"].includes(value.locale)&&typeof value.text==="string"&&value.text.trim())return value;
 }catch{/* The in-memory editor remains available when storage is blocked. */}
}

export function useStudioPrompt(item:StudioItem|undefined,missing=false,edit:ReturnType<typeof useStudioVersions>,drafts:Map<string,string>,switching:boolean,progress?:string|null,scene=false){
 const {projectId,t,locale,summary,base,localTools,offline,refresh}=useProjectWorkspace();
 const query=useSearchParams();
 const id=query.get("creationId");
 // Only an unconfirmed creation is recoverable. Ordinary typing and edits stay in memory.
 const storageKey="pf:studio:interrupted:1:"+projectId;
 const [interrupted,setInterrupted]=useState(()=>localTools&&!id&&!missing?readInterrupted(storageKey):undefined);
 const [busy,setBusy]=useState(false);
 const [issue,report]=useState<PromptIssue>(interrupted?"unconfirmed":"");
 const [resolution,setResolution]=useState(interrupted?.resolution??"48");
 const [kind,setKind]=useState(interrupted?.kind??1);
 const [newFor,setNew]=useState(interrupted?item?.id:undefined);
 const [,redraw]=useState(0);
 const field=useRef<HTMLTextAreaElement>(null);
 const composing=useRef(false);
 const detailsId=useId();
 const creating=scene||!item||newFor===item.id;
 const type=creating?kind:item.type;
 const request=type===0
   ? {voxel:resolution==="32"?{grid:32,cellPx:64} as const:{grid:48,cellPx:128} as const}
   : {requestedForm:type===2?"clip":"still"} as const;
 const editKey=JSON.stringify([projectId,"edit",item?.id,edit.artifact?.revisionId]);
 const newKey=(value:number)=>JSON.stringify([projectId,"new",value]);
 const key=creating?newKey(type):editKey;
 const recovering=creating&&interrupted?.kind===kind;
 const draft=drafts.get(key)??(recovering?interrupted.text:"");
 const retry=recovering&&interrupted.text===draft&&(kind!==0||resolution===interrupted.resolution);
 const conflict=useMemo(()=>creating&&!retry?modeConflict(type,draft):undefined,[creating,retry,type,draft]);
 function clearInterrupted(){
   try{sessionStorage.removeItem(storageKey)}catch{}
   setInterrupted(undefined);
 }
 function setDraft(text:string,target=key){
   if(recovering&&target===key){clearInterrupted();report("")}
   else if(typeof issue==="object")report("");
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
   if(clear){
     const view=url.searchParams.get("view");
     url.search=new URLSearchParams({workbench:"canvas",layout:"studio"}).toString();
     if(view==="canvas"||view==="inventory")url.searchParams.set("view",view);
   }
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
 const submitted=useRef<{id:string;key:string;text:string}|null>(null);
 const create=useAutomaticCreation(projectId,true,receipt=>{
   if(!receipt.creationId)throw Error("missing_receipt");
   submitted.current={id:receipt.creationId,key,text:draft};
   setScope({creationId:receipt.creationId});
 });
 function dismissStopped(){
   const last=submitted.current;
   if(last&&last.id===id&&!drafts.has(last.key))setDraft(last.text,last.key);
   submitted.current=null;
   setScope({});
 }
 const readonly=!creating&&(!edit.editable||edit.compare||edit.candidate||!edit.version);
 const disabled=switching||!localTools||offline||missing||!!summary?.running||!!id||busy||readonly||(type===0&&!voxel)||!!conflict;
 const lock=useRef(false);
 const send=async()=>{
   if(disabled||lock.current||composing.current||!draft.trim())return;
   lock.current=true;setBusy(true);report("");origin.current=item?.id??"";
   // An interface language change must not turn a retry into a different order.
   const language=retry?interrupted.locale:planLocale(locale);
   const legacy=retry&&interrupted.hintVersion!==2;
   try{
     if(!creating)await edit.modify(draft.trim());
     else await create({prompt:studioPrompt(type,draft,language,legacy),locale:language,productionMode:"agent",...request});
     setDraft("");
   }catch(e){
     if(!creating){
       report(e instanceof Error&&e.message==="unsupported"?"unsupported":"modify");
     }else if(e instanceof ApiError&&e.status&&e.status>=400&&e.status<500&&e.status!==408&&e.message!=="submission_uncertain"){
       // A definitive validation error resolves an interrupted retry. Keep the input editable.
       if(retry&&(e.status===400||e.status===422))setDraft(draft);
       report({code:e.message,details:e.details});
     }else{
       const pending:InterruptedDraft={kind,resolution,text:draft,locale:language,hintVersion:legacy?undefined:2};
       setInterrupted(pending);
       try{
         sessionStorage.setItem(storageKey,JSON.stringify(pending));
         report("unconfirmed");
       }catch{
         report("storage");
       }
     }
   }
   finally{setBusy(false);lock.current=false}
 };
 const samples=[t("生成一栋青瓦小屋","Create a cottage"),t("生成金色宝箱","Create a treasure chest"),t("生成火苗循环动画","Create a looping flame")];
 const start=(next?:number)=>{setNew(item?.id);setKind(next??item?.type??kind);report("");requestAnimationFrame(()=>field.current?.focus())};
 const problem=typeof issue==="object"?rejectionMessage(issue,t)??t("提交被拒绝，请核对需求和项目权限。","Request rejected. Check the prompt and project access."):
   issue==="unconfirmed"?t("提交未确认，请先检查任务记录。相同需求重试沿用原提交编号。","Submission unconfirmed. Check job history before retrying the same request."):
   issue==="storage"?t("提交未确认，请先检查任务记录。浏览器无法保存草稿，刷新前请复制需求。","Submission unconfirmed. Check job history and copy the prompt before reloading. Storage unavailable."):
   issue==="unsupported"?t("支持暖橙、冰蓝或镜像。其他修改请用 Agent 指令。","Use Amber, Ice blue or Flip."):
   issue==="modify"?t("修改未完成，请核对版本和素材限制","Check version and asset restrictions"):"";
 const message=problem||(error?t("连接中断，正在核对原任务","Checking the existing job"):stopped?
   t("任务已停止","Task stopped")+" · "+(job?.error?rejectionMessage(job.error,t)??job.error.code:job?.state??""):
   ready?t("计划已就绪","Plan ready"):id?t("正在准备生成…","Preparing…"):summary?.running?(progress||t("正在生成…","Generating…")):
   busy?t("正在提交…","Submitting…"):!localTools||offline?t("只读","Read only"):type===0&&!voxel?t("本机未启用体素","Voxel unavailable"):"");
 const waiting=!!(!problem&&!error&&!stopped&&!ready&&(id||summary?.running||busy));
 const launch=launchSummary({locale,manual:false,mode:"agent",...request});
 const blocked=offline?t("连接中断，请刷新后重试","Offline. Reconnect and refresh."):
   !localTools?t("只读环境，请在本地工作台创作","Read only. Use the local workspace."):
   missing?t("素材不可用，请重新选择","Asset unavailable. Select another one."):
   switching?t("正在切换素材…","Switching assets…"):
   busy||id||summary?.running?message:
   !creating&&edit.unavailable?t("请重试加载版本或重新选择素材","Retry loading this version or select another asset."):
   type===0&&!voxel?t("体素功能不可用，请检查本地服务","Voxel unavailable. Check the local service."):
   readonly?t("当前版本只读，可切回生效版或新建","Read only. Select the active version or create a new asset."):"";
 const action=type===0?t("打开体素编辑器预览修改","Preview in the voxel editor"):
   edit.layered?t("提交 Agent 修改指令","Send an Agent edit"):
   t("改色或镜像生成候选版本","Tint or flip to create a candidate");
 const modelEdit=type!==0&&edit.layered;
 const guidance=!blocked&&conflict;
 const target=guidance?guidance.target:undefined;
 const targetDraft=target===undefined?undefined:drafts.get(newKey(target))??(interrupted?.kind===target?interrupted.text:undefined);
 // A suggested switch copies the request only into an empty draft. Manual selection still
 // restores each mode's own text, including unconfirmed submissions.
 const transfer=target!==undefined&&(target!==0||voxel)&&(!targetDraft||targetDraft===draft);
 const types=[t("3D 体素","3D voxel"),t("2D 精灵","2D sprite"),t("动画","Animation")];
 const details=<div id={detailsId} className="ws-launch-details">
   {creating?<span>{launch.label} · {launch.output}</span>:<span className="ws-launch-target">
     <b title={item?.name}>{item?.name}</b>
     {edit.version&&<span>{edit.version} · {edit.status}</span>}
     {edit.artifact&&type!==0&&<span>{type===2?t("图集 ","Sheet "):""}{edit.artifact.width} × {edit.artifact.height} px</span>}
   </span>}
   {guidance?<div role="status" className="ws-prompt-guide">
     <span>{target===0&&!voxel?t("需要 3D 体素，本机暂未启用。请检查本地服务。","3D voxel is unavailable. Check the local service."):
       creationGuidance(guidance.reason,t)}</span>
     {transfer&&<button type="button" onClick={()=>{
       if(!targetDraft)setDraft(draft,newKey(target));
       start(target);
     }}>{t("切换到","Switch to ")+types[target]}</button>}
   </div>:<span>{blocked||(creating?launch.usage:action+" · "+(modelEdit?launch.usage:t("不调用模型","No model call")))}</span>}
 </div>;
 // Persistent capability hints are already next to the action. Keep the artwork unobscured.
 const status=message&&!waiting&&(problem||error||stopped||ready)?<div className="ws-notice" role="status"><span>{message}</span>
 {ready&&<button onClick={view}>{t("查看","View")}</button>}
 {stopped&&<button onClick={dismissStopped}>{t("关闭","Dismiss")}</button>}
 {problem&&<button aria-label={t("关闭提示","Dismiss notice")} onClick={()=>report("")}><Icon name="close"/></button>}</div>:null;
 const dock=<footer>
 <div className="row">
 {item&&!scene&&<button className={"ws-target"+(!creating?" active":"")} aria-pressed={!creating} disabled={busy} title={item.name} onClick={()=>{setNew(undefined);report("")}}>{t("修改 · ","Edit · ")+item.name}</button>}
 <button className={creating?"active":""} aria-pressed={creating} disabled={busy} onClick={()=>start()}>＋ {t("新建","New")}</button><i/>
 <select aria-label={t("素材类型","Type")} disabled={!creating||busy} value={type} onChange={e=>{setKind(Number(e.target.value));report("")}}>
 {types.map((s,i)=><option key={i} value={i}>{s}</option>)}</select></div>
 <textarea ref={field} aria-label={t("创作需求","Prompt")} aria-describedby={detailsId} aria-invalid={guidance?true:undefined} enterKeyHint="send" value={draft}
   disabled={busy||switching} onChange={e=>setDraft(e.target.value)}
   onCompositionStart={()=>{composing.current=true}} onCompositionEnd={()=>{composing.current=false}}
   onBlur={()=>{composing.current=false}} onKeyDown={e=>{
   if(e.key!=="Enter"||e.shiftKey||e.altKey||e.ctrlKey||e.metaKey||composing.current||e.nativeEvent.isComposing||e.nativeEvent.keyCode===229)return;
   e.preventDefault();
   if(!e.repeat)void send();
 }} placeholder={creating?t("描述新素材，试试下方示例…","Describe your asset…"):
   readonly?t("当前版本只读，可新建素材","Read only. Create a new asset."):
   modelEdit?t("描述想让 Agent 修改的内容…","Describe an edit for the Agent…"):
   t("输入暖橙、冰蓝或镜像","Type Amber, Ice blue or Flip")}/>
 {details}
 <div className="row">{creating&&<button type="button" className="tile" title={samples[type]} aria-label={samples[type]} disabled={busy} onClick={()=>{setDraft(samples[type]!);field.current?.focus()}}><Icon name="sparkles"/><span>{samples[type]}</span></button>}<i/>
 {type===0&&creating&&<select aria-label={t("体素规格","Voxel resolution")} value={resolution} disabled={busy} onChange={e=>setResolution(e.target.value)}>
   <option value="32">32³ · 64px</option><option value="48">48³ · 128px</option>
 </select>}
 <button type="button" className="ws-primary" aria-describedby={detailsId} onClick={send} disabled={disabled||!draft.trim()}>{creating?t("生成 ↑","Create ↑"):t("修改 ↑","Edit ↑")}</button></div>
 </footer>;
 const quick=(text:string)=>{
   if(busy||switching||!edit.editable||edit.compare||edit.candidate)return;
   setNew(undefined);
   setDraft(text,editKey);
   requestAnimationFrame(()=>field.current?.focus());
 };
 return {dock,status,kind,voxel,waiting:waiting?message:null,start,quick,finish:()=>setNew(undefined)};
}

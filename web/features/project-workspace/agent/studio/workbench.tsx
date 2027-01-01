"use client";
import {type ReactNode,useEffect,useLayoutEffect,useRef,useState,useTransition} from "react";
import dynamic from "next/dynamic";
import {WorkspaceIcon as Icon} from "../../../../shared/ui/workspace-icon";
import {ReviewNote} from "../../review-note";
import {SourceDownload} from "../../../../shared/assets/source-download";
import {studioCopy} from "../../../../shared/copy/studio-copy";
import {StudioExport} from "./export";
import {VoxelDelivery} from "../../../../shared/assets/voxel-delivery";
import {media,useProjectWorkspace} from "../../project-shell";
import type {Variant} from "../../types";
import type {Thread} from "../edit-thread";
import {useStudioVersions} from "./versions";
import { PixelForgeWait } from "../../creation/pixel-forge";
import {useStudioPrompt} from "./prompt";
import {useSampleEditor} from "../../../sample-editor/entry";
import {StudioLayout,type StudioItem} from "./layout";
import {Scene} from "./scene";
import {PixelEditor,type PixelSession} from "../canvas/pixel-editor";
import {type Artifact,category,Cell,useSheet} from "./sheet";

const ReferenceStudio=dynamic(()=>import("./reference").then(m=>m.ReferenceStudio));

type Viewport={zoom:number;x:number;y:number;grid:boolean;frame?:number;yaw?:number};
const home={x:0,y:0,zoom:1};
const emptyView:Viewport={...home,grid:true};
function useStageView(project:string,artifact?:Artifact){
 const [views,setViews]=useState(new Map<string,Viewport>());
 const keyFor=(asset?:string,revision?:string)=>JSON.stringify([project,asset,revision]);
 const key=keyFor(artifact?.assetId,artifact?.revisionId);
 function update(patch:Partial<Viewport>,target=key){
  setViews(previous=>{
   const next=new Map(previous);
   next.delete(target);
   next.set(target,{...emptyView,...previous.get(target),...patch});
   if(next.size>32)next.delete(next.keys().next().value!);
   return next;
  });
 }
 return {key,keyFor,view:views.get(key)??emptyView,update};
}

function Thumbnail({project,o}:{project:string;o:Variant}){
 const a=o.artifact!;
 const [broken,fail]=useState(false);
 const rect=a.preview?.kind==="animation"?a.preview.frames[0]?.rect:undefined;
 return broken?<Icon name="image"/>:<span style={{display:"grid",width:42,height:42,flex:"none",overflow:"hidden"}}>
 <img loading="lazy" width="42" height="42" alt="" src={media(project,a.fileId)} onError={()=>fail(true)}
 style={!rect||!rect[2]||!rect[3]?{objectFit:"contain"}:{maxWidth:"none",width:42*a.width/rect[2],height:42*a.height/rect[3],transform:"translate("+(-42*rect[0]/rect[2])+"px,"+(-42*rect[1]/rect[3])+"px)"}}/></span>;
}
type Props={inventory:ReactNode;progress?:string|null;advanced?:()=>void;activity:ReactNode;history:ReactNode;links:ReactNode;thread:Thread;items:Variant[];selected?:Variant;choose:(item:Variant)=>void;canvasHref:string;missing:boolean;prompt?:string|null};
export function StudioWorkbench(p:Props){
 const {projectId,summary,t,locale,dark,studioDrafts,localTools}=useProjectWorkspace();
 const [limit,setLimit]=useState(40);
 const records=new Map<string,Variant>();
 for(const o of p.items)if(o.artifact&&!records.has(o.artifact.assetId))records.set(o.artifact.assetId,o);
 const versions=useStudioVersions(p.selected?.artifact??undefined,p.thread);
 const a=versions.artifact;
 if(p.selected?.artifact)records.set(p.selected.artifact.assetId,p.selected);
 const all=Array.from(records.values(),o=>({
   id:o.artifact!.assetId,name:o.slot.spec.name,type:category(o.artifact!),
   thumb:<Thumbnail key={o.artifact!.fileId} project={projectId} o={o}/>
 }));
 const selected=all.find(o=>o.id===p.selected?.artifact?.assetId);
 const items=all.slice(0,limit);
 if(selected&&!items.includes(selected))items.unshift(selected);
 const [switching,switchTo]=useTransition();
 const [scene,setScene]=useState(false);
 const composer=useStudioPrompt(selected,p.missing,versions,studioDrafts,switching,p.progress,scene);
 const choose=(item:StudioItem)=>{switchTo(()=>{composer.finish();p.choose(records.get(item.id)!)})};
 const {sheet,failed,retry}=useSheet(projectId,a);
 const [playing,play]=useState(false);
 const {key,keyFor,view,update}=useStageView(projectId,a);
 const [exportId,openExport]=useState<string>();
 const revision=a?.revisionId;
 const angle=view.yaw===undefined?-1:sheet?.frames.findIndex(cell=>cell.yaw===view.yaw)??-1;
 const frame=sheet?(angle>=0?angle:Math.min(view.frame??sheet.start,sheet.frames.length-1)):0;
 const position=(n:number)=>update({frame:n,yaw:sheet?.frames[n]?.yaw});
 const {x,y,zoom,grid}=view;
 const drag=useRef<{x:number;y:number}|null>(null);
 const dialog=useRef<HTMLDialogElement>(null);
 function reset(){update(home)}
 useEffect(()=>{drag.current=null;openExport(undefined);play(false);dialog.current?.close()},[key]);
 useEffect(()=>{
   if(!playing||!sheet)return;
   const change=()=>{if(document.hidden)play(false)};
   document.addEventListener("visibilitychange",change);
   const timer=setTimeout(()=>{
     if(frame+1===sheet.frames.length&&a?.preview?.playback==="once")play(false);
     else position((frame+1)%sheet.frames.length);
   },sheet.frames[frame]?.durationMs??(selected?.type===0?640:100));
   return ()=>{clearTimeout(timer);document.removeEventListener("visibilitychange",change)};
 },[playing,sheet,frame,key]);
 const cell=sheet?.frames[frame];
 const deg=cell?.yaw;
 const caption=deg!=null?[t("正面","Front"),t("右前方","Front right"),t("右侧","Right"),t("右后方","Rear right"),t("背面","Rear"),t("左后方","Rear left"),t("左侧","Left"),t("左前方","Front left")][deg/45]+" · "+deg+"°":selected?.type===2?t("第 ","Frame ")+(frame+1)+" / "+sheet?.frames.length:t("静态精灵","Still");
 const zoomBy=(delta:number)=>update({zoom:Math.min(5,Math.max(.25,zoom+delta))});
 const waiting=!p.missing&&composer.waiting;
 const stageRef=useRef<HTMLDivElement>(null);
 const stage=versions.unavailable?<div className="ws-stage center" role="alert" ref={stageRef} tabIndex={-1}>
 <button onClick={versions.retry}>{versions.unavailable}</button></div>:
 a?<div className="ws-stage center" aria-label={selected?.name} ref={stageRef} tabIndex={-1}
 onDoubleClick={e=>beginRetouch(e.currentTarget)} onWheel={e=>{if(e.deltaY)zoomBy(e.deltaY>0?-.25:.25)}}
 onPointerDown={e=>{if(!sheet)return;drag.current={x:e.clientX-x,y:e.clientY-y};e.currentTarget.setPointerCapture(e.pointerId)}}
 onPointerMove={e=>{if(drag.current)update({x:e.clientX-drag.current.x,y:e.clientY-drag.current.y})}}
 onLostPointerCapture={()=>drag.current=null}>
 {sheet?<div className="ws-transform" style={{transform:"translate("+x+"px,"+y+"px) scale("+zoom+")"}}><Cell sheet={sheet} index={frame} hero/></div>:
 failed?<button onClick={retry}>{t("预览不可用，重试","Preview unavailable. Retry")}</button>:waiting?<PixelForgeWait label={waiting}/>:<p role="status">{t("加载中…","Loading…")}</p>}
 {waiting&&(sheet||failed)&&<div className="ws-forging"><PixelForgeWait compact label={waiting}/></div>}
 </div>:waiting?<div className="ws-stage center"><PixelForgeWait label={waiting}/></div>:p.missing?<div className="ws-stage center" role="alert">{t("未找到指定素材，请重新选择","Asset unavailable. Select another asset.")}</div>:undefined;
 const timeline=sheet&&<>
 <div className="center">{sheet.frames.length>1&&<button onClick={()=>play(!playing)}>{playing?t("Ⅱ 暂停","Ⅱ Pause"):selected?.type===0?t("▶ 自动旋转","▶ Rotate"):t("▶ 播放","▶ Play")}</button>}<small>{caption}</small></div>
 {sheet.frames.length>1&&<div className="row panel ws-strip">{sheet.frames.map((f,j)=>
 <button key={j} title={f.yaw!=null?f.yaw+"°":t("帧 ","Frame ")+(j+1)} aria-pressed={j===frame} className={j===frame?"active":""} onClick={()=>{play(false);position(j)}}><Cell sheet={sheet} index={j}/></button>)}</div>}</>;
 const [model,showModel]=useState(false);
 const plans=new Set<string>();
 const recent=all.filter(item=>{
   const plan=records.get(item.id)!.planId;
   if(plans.has(plan))return false;
   plans.add(plan);return true;
 }).slice(0,4);
 const more=all.length>limit?<button onClick={()=>setLimit(n=>n+40)}>{t("显示更多","Show more")}</button>:null;

 const sessions=useRef(new Map<string,PixelSession>());
 const [editing,edit]=useState<{asset:Artifact;title:string;frame?:number}>();
 const origin=useRef<HTMLElement|null>(null);
 const canvasButton=useRef<HTMLButtonElement>(null);
 function fromScene(o:Variant,frame:number){
  setScene(false);
  if(o.artifact)update({frame,yaw:undefined},keyFor(o.artifact.assetId,o.artifact.revisionId));
  switchTo(()=>{composer.finish();p.choose(o)});
 }
 const sample=useSampleEditor(locale,!!summary?.running||switching);
 const reference=!!(localTools&&versions.editable&&!switching&&!versions.compare&&!versions.candidate&&sheet&&a&&
   a.revisionId===p.selected?.artifact?.revisionId&&p.selected.slot.spec.form==="still"&&!p.selected.slot.spec.character&&
   !a.modelFiles&&!a.preview&&a.width>=2&&a.width<=1024&&a.height>=2&&a.height<=1024);
 const retouch=!!(a&&!switching&&versions.editable&&sheet&&(selected?.type===1&&p.selected?.slot.spec.form==="still"||selected?.type===2)&&!p.thread.data?.enabled);
 const canExport=versions.canExport&&!switching;
 function beginRetouch(trigger:HTMLElement){
  if(!retouch||!a||!selected)return;
  play(false);
  origin.current=trigger;
  const clip=selected.type===2;
  edit({asset:a,title:selected.name+(clip?" · "+caption:""),frame:clip?frame:undefined});
 }
 useLayoutEffect(()=>{
  const trigger=origin.current;
  if(editing||!trigger)return;
  origin.current=null;
  const target=trigger.isConnected&&!trigger.matches(":disabled")?trigger:stageRef.current??canvasButton.current;
  target?.focus({preventScroll:true});
 },[editing]);
 return <>
 {scene&&<Scene items={p.items} initial={a&&{revisionId:a.revisionId,frame:sheet?frame:undefined}} dock={composer.dock} status={composer.status} waiting={composer.waiting} close={()=>setScene(false)} go={fromScene} sessions={sessions.current} busy={switching||p.thread.working}/>}
 {editing&&<PixelEditor key={editing.asset.revisionId} {...editing} ink="#1946ee" sessions={sessions.current}
  unavailable={!retouch||editing.asset.revisionId!==revision||editing.asset.assetId!==a?.assetId}
  onAdopted={id=>update({...view,frame},keyFor(editing.asset.assetId,id))}
  close={()=>{edit(undefined);versions.retry()}}/>}
 {sample.dialog}
 <StudioLayout entry={<><button ref={canvasButton} aria-label={t("无限画布","Canvas")} onClick={()=>{play(false);setScene(true)}}><Icon name="infinity"/>{t("画布","Canvas")}</button>{a?.modelFiles&&versions.editable&&!switching&&<button onClick={()=>{play(false);void versions.modify(t("体素切片","Voxel slices"))}}><Icon name="edit"/>{t("切片","Slices")}</button>}{retouch&&<button onClick={e=>beginRetouch(e.currentTarget)}><Icon name="edit"/>{t("精修","Retouch")}</button>}</>} project={summary!.project.name} t={t} dark={dark} items={items} selected={selected} choose={choose}
 kind={composer.kind} version={versions.version} versionStatus={versions.status} versions={versions.versions} compare={versions.compare} onCompare={versions.onCompare}
 quick={versions.editable&&!switching?composer.quick:undefined} dock={!scene&&<>{p.inventory}{composer.dock}</>} save={a&&sheet&&versions.version&&canExport?()=>{play(false);openExport(revision)}:undefined}
 status={<>{a&&sheet&&versions.version&&exportId===revision&&canExport&&<StudioExport artifact={a} sheet={sheet} index={frame} caption={caption} version={versions.version} status={versions.status} close={()=>openExport(undefined)}/>}{!scene&&composer.status}{versions.popup}</>} onNew={composer.start} recent={recent} more={<>{more}{p.history}</>} plain={!grid}
 sample={localTools&&!items.length&&sample.button}
 stage={stage} timeline={timeline} colors={sheet?.colorsAt(frame)}
 meta={cell&&[t("3D 体素","3D voxel"),t("2D 精灵","2D sprite"),t("动画","Animation")][selected!.type]+"　·　"+cell.rect[2]+" × "+cell.rect[3]+" px"+(sheet!.frames.length>1?"　·　"+sheet!.frames.length+(deg!=null?t(" 方向"," views"):t(" 帧"," frames")):"")}
 tools={<>
 <button aria-label={t("切换网格","Grid")} aria-pressed={grid} onClick={()=>update({grid:!grid})}><Icon name="grid"/></button>
 <button onClick={()=>zoomBy(-.25)}>−</button><small>{Math.round(100*zoom)}%</small><button onClick={()=>zoomBy(.25)}>＋</button>
 <button aria-label={t("重置画布","Reset")} onClick={reset}><Icon name="scan"/></button>
 </>}
 messages={<>{a?.revisionId===p.selected?.artifact?.revisionId&&<ReviewNote artifact={a}/>}{versions.review}{versions.issue}{p.thread.working?t("正在修改…","Editing…"):p.thread.problem}{p.prompt&&<div className="bubble">{p.prompt}</div>}{p.activity}</>}
 conversions={<>{reference&&a&&a.width===64&&a.height===64&&<ReferenceStudio key={a.revisionId} source={a} records={records}/>}
 {reference&&a&&composer.voxel&&<ReferenceStudio key={"voxel-"+a.revisionId} source={a} records={records} voxel/>}</>}
 actions={<>{p.links}
 {a&&versions.version&&canExport&&a.revisionId===p.selected?.artifact?.revisionId&&
   a.sourceFiles?.map(file=><SourceDownload key={file.fileId} media={media(projectId,file.fileId)} revisionId={a.revisionId} t={studioCopy[locale]} label={t("下载 Aseprite 源文件","Download Aseprite source")}/>)}
 {p.advanced&&!versions.candidate&&!versions.compare&&a?.revisionId===p.selected?.artifact?.revisionId&&<button className="full tile" onClick={p.advanced}>{t("Agent 指令与风格","Agent instructions & style")}</button>}<details><summary>{t("高级工具","Advanced tools")}</summary><a target="_blank" rel="noopener" href={p.canvasHref}>{t("手绘与场景 ↗","Paint and scenes ↗")}</a><br/><a target="_blank" rel="noopener" href={"/library?"+new URLSearchParams({project:projectId,...(a?{asset:a.assetId,revision:a.revisionId}:{})})}>{t("素材库 ↗","Library ↗")}</a><br/><a target="_blank" rel="noopener" href={"/library/import?project="+encodeURIComponent(projectId)}>{t("导入骨骼 ↗","Import rig ↗")}</a></details>{a&&canExport&&selected?.type===0&&<><button onClick={()=>{play(false);showModel(true);dialog.current?.showModal()}}>{t("3D 模型与切片","3D model and slices")}</button>
 <dialog className="ws-model" ref={dialog} onClose={()=>showModel(false)}><button onClick={()=>dialog.current?.close()}>{t("关闭","Close")}</button>
 {model&&<VoxelDelivery projectId={projectId} artifact={a} mode="preview"/>}</dialog></>}</>}/></>;
}

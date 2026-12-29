"use client";
import {useEffect,useRef,useState,useTransition} from "react";
import {WorkspaceIcon as Icon} from "../../../../shared/ui/workspace-icon";
import {StudioExport} from "./export";
import {VoxelDelivery} from "../../../../shared/assets/voxel-delivery";
import {media,useProjectWorkspace} from "../../project-shell";
import type {Variant} from "../../types";
import type {Thread} from "../edit-thread";
import {useStudioVersions} from "./versions";
import {useStudioPrompt} from "./prompt";
import {StudioLayout,type StudioItem} from "./layout";
import {category,Cell,useSheet} from "./sheet";

function Thumbnail({project,o}:{project:string;o:Variant}){
 const a=o.artifact!;
 const [broken,fail]=useState(false);
 const rect=a.preview?.kind==="animation"?a.preview.frames[0]?.rect:undefined;
 return broken?<Icon name="image"/>:<span style={{display:"grid",width:42,height:42,flex:"none",overflow:"hidden"}}>
 <img loading="lazy" width="42" height="42" alt="" src={media(project,a.fileId)} onError={()=>fail(true)}
 style={!rect||!rect[2]||!rect[3]?{objectFit:"contain"}:{maxWidth:"none",width:42*a.width/rect[2],height:42*a.height/rect[3],transform:"translate("+(-42*rect[0]/rect[2])+"px,"+(-42*rect[1]/rect[3])+"px)"}}/></span>;
}
type Props={drafts:Map<string,string>;thread:Thread;items:Variant[];selected?:Variant;choose:(item:Variant)=>void;back:string;missing:boolean;prompt?:string|null};
export function StudioWorkbench(p:Props){
 const {projectId,summary,t}=useProjectWorkspace();
 const [limit,setLimit]=useState(40);
 const records=new Map<string,Variant>();
 for(const o of p.items)if(o.artifact&&!records.has(o.artifact.assetId))records.set(o.artifact.assetId,o);
 const versions=useStudioVersions(p.selected?.artifact??undefined,p.thread);
 const a=versions.artifact;
 if(a&&p.selected)records.set(a.assetId,p.selected);
 const all=Array.from(records.values(),o=>({
   id:o.artifact!.assetId,name:o.slot.spec.name,type:category(o.artifact!),
   thumb:<Thumbnail key={o.artifact!.fileId} project={projectId} o={o}/>
 }));
 const selected=all.find(o=>o.id===a?.assetId);
 const items=all.slice(0,limit);
 if(selected&&!items.includes(selected))items.unshift(selected);
 const [switching,switchTo]=useTransition();
 const composer=useStudioPrompt(selected,p.missing,versions,p.drafts,switching);
 const choose=(item:StudioItem)=>{switchTo(()=>{composer.finish();p.choose(records.get(item.id)!)})};
 const {sheet,failed,retry}=useSheet(projectId,a);
 const [playing,play]=useState(false);
 const [positions,setPositions]=useState<Record<string,number>>({});
 const key=a?.assetId??"";
 const [exportId,openExport]=useState<string>();
 const revision=a?.revisionId;
 useEffect(()=>{openExport(undefined);play(false);dialog.current?.close()},[revision]);
 const query=new URLSearchParams(p.back.split("?")[1]);
 query.delete("layout");
 const classic=p.back.split("?")[0]+"?"+query;
 query.set("workbench","canvas");
 const canvas=p.back.split("?")[0]+"?"+query;
 const frame=sheet?(positions[key]??sheet.start)%sheet.frames.length:0;
 const position=(n:number)=>setPositions(old=>({...old,[key]:n}));
 const [zoom,scale]=useState(1);
 const [grid,toggle]=useState(true);
 const [{x,y},move]=useState({x:0,y:0});
 const drag=useRef<{x:number;y:number}|null>(null);
 const dialog=useRef<HTMLDialogElement>(null);
 function reset(){scale(1);move({x:0,y:0})}
 useEffect(()=>{reset();play(false);dialog.current?.close()},[key]);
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
 const zoomBy=(delta:number)=>scale(n=>Math.min(5,Math.max(.25,n+delta)));
 const stage=a?<div className="ws-stage center" aria-label={selected?.name}
 onWheel={e=>zoomBy(e.deltaY>0?-.25:.25)}
 onPointerDown={e=>{if(!sheet)return;drag.current={x:e.clientX-x,y:e.clientY-y};e.currentTarget.setPointerCapture(e.pointerId)}}
 onPointerMove={e=>{if(drag.current)move({x:e.clientX-drag.current.x,y:e.clientY-drag.current.y})}}
 onLostPointerCapture={()=>drag.current=null}>
 {sheet?<div className="ws-transform" style={{transform:"translate("+x+"px,"+y+"px) scale("+zoom+")"}}><Cell sheet={sheet} index={frame} hero/></div>:
 failed?<button onClick={retry}>{t("预览不可用，重试","Preview unavailable. Retry")}</button>:<p role="status">{t("加载中…","Loading…")}</p>}
 </div>:p.missing?<div className="ws-stage center" role="alert">{t("未找到指定素材，请重新选择","Asset unavailable. Select another asset.")}</div>:undefined;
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
 return <StudioLayout project={summary!.project.name} t={t} back={classic} items={items} selected={selected} choose={choose}
 version={versions.version} versions={versions.versions} compare={versions.compare} onCompare={versions.onCompare}
 quick={versions.editable?composer.quick:undefined} dock={composer.dock} save={a&&sheet&&versions.version&&!versions.candidate?()=>{play(false);openExport(revision)}:undefined}
 status={<>{a&&sheet&&versions.version&&exportId===revision&&!versions.candidate&&<StudioExport artifact={a} sheet={sheet} index={frame} caption={caption} version={versions.version} close={()=>openExport(undefined)}/>}{composer.status}{versions.popup}</>} onNew={composer.start} recent={recent} more={more} plain={!grid}
 stage={stage} timeline={timeline} colors={sheet?.colors}
 meta={cell&&[t("3D 体素","3D voxel"),t("2D 精灵","2D sprite"),t("动画","Animation")][selected!.type]+"　·　"+cell.rect[2]+" × "+cell.rect[3]+" px"+(sheet!.frames.length>1?"　·　"+sheet!.frames.length+(deg!=null?t(" 方向"," views"):t(" 帧"," frames")):"")}
 tools={<>
 <button aria-label={t("切换网格","Grid")} aria-pressed={grid} onClick={()=>toggle(!grid)}><Icon name="grid"/></button>
 <button onClick={()=>zoomBy(-.25)}>−</button><small>{Math.round(100*zoom)}%</small><button onClick={()=>zoomBy(.25)}>＋</button>
 <button aria-label={t("重置画布","Reset")} onClick={reset}><Icon name="scan"/></button>
 </>}
 messages={<>{versions.review}{versions.issue}{p.thread.working?t("正在修改…","Editing…"):p.thread.problem}{p.prompt&&<div className="bubble">{p.prompt}</div>}</>}
 actions={<><details><summary>{t("高级工具","Advanced tools")}</summary><a target="_blank" rel="noopener" href={canvas}>{t("手绘与场景 ↗","Paint and scenes ↗")}</a><br/><a target="_blank" rel="noopener" href={classic}>{t("经典工作台与风格 ↗","Classic and styles ↗")}</a><br/><a target="_blank" rel="noopener" href={"/library?"+new URLSearchParams({project:projectId,...(a?{asset:a.assetId,revision:a.revisionId}:{})})}>{t("素材库 ↗","Library ↗")}</a><br/><a target="_blank" rel="noopener" href={"/library/import?project="+encodeURIComponent(projectId)}>{t("导入骨骼 ↗","Import rig ↗")}</a></details>{a&&selected?.type===0&&<><button onClick={()=>{play(false);showModel(true);dialog.current?.showModal()}}>{t("3D 模型与切片","3D model and slices")}</button>
 <dialog className="ws-model" ref={dialog} onClose={()=>showModel(false)}><button onClick={()=>dialog.current?.close()}>{t("关闭","Close")}</button>
 {model&&<VoxelDelivery projectId={projectId} artifact={a} mode="preview"/>}</dialog></>}</>}/>;
}

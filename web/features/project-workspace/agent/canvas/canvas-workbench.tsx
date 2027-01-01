"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import Link from "next/link";
import { WorkspaceIcon as Icon } from "../../../../shared/ui/workspace-icon";
import { media, useProjectWorkspace } from "../../project-shell";
import type { Variant } from "../../types";
import { canvasLink, documentKey } from "./policy";
import "./canvas.css";
import { MotionStage } from "./motion-stage";
import { PixelEditor,type PixelSession } from "./pixel-editor";
import { PixelForgeWait } from "../../creation/pixel-forge";
import { CanvasJob } from "./canvas-job";

import type { Thread } from '../edit-thread';

type Props = {
  switching?:boolean;thread?:Thread;
  items: Variant[]; selected?: Variant; choose: (item: Variant) => void;
  composer: ReactNode; details: ReactNode; progress: string; versions: Variant[];
};

export function CanvasWorkbench({switching,thread,items, selected, choose, composer, details, progress, versions}: Props) {
  const [swatches,setSwatches]=useState<{id:string;colors:string[]}>();
  const [ink,setInk]=useState("#1946ee");
  function sample(image:HTMLImageElement,id:string){
    const w=image.naturalWidth,h=image.naturalHeight;
    if(!w||!h||w*h>262144)return;
    const surface=document.createElement("canvas");
    surface.width=w;surface.height=h;
    const ctx=surface.getContext("2d");
    if(!ctx)return;
    ctx.drawImage(image,0,0);
    const data=ctx.getImageData(0,0,w,h).data, counts=new Map<number,number>();
    for(let i=0;i<data.length;i+=4){
      if(data[i+3]<128)continue;
      const rgb=data[i]*65536+data[i+1]*256+data[i+2];
      counts.set(rgb,(counts.get(rgb)??0)+1);
    }
    setSwatches({id,colors:[...counts].sort((a,b)=>b[1]-a[1]).slice(0,8).map(([rgb])=>"#"+rgb.toString(16).padStart(6,"0"))});
  }
  const [editing,setEditing]=useState<NonNullable<Variant["artifact"]>>();
  const session=useRef(new Map<string,PixelSession>());
  const positions=useRef(new Map<string,number>());
  const { projectId, summary, t, localTools, dark, toggleTheme } = useProjectWorkspace();
  const path = usePathname(), query = useSearchParams();

  const [panel,setPanel] = useState<"details"|"assets"|"command"|null>(null);
  const [offset,setOffset] = useState(0);
  const [views,setViews]=useState<Record<string,string>>({});
  const [grid,setGrid] = useState(false);
  const [scales,setScales] = useState<Record<string,number>>({});
  const a = selected?.artifact;
  const opened=useRef("");
  const canEdit=!thread&&localTools&&!!a&&!a.modelFiles&&!selected?.slot.spec.voxel&&
    (selected?.slot.spec.form==="still"||a.preview?.kind==="animation"&&!!a.preview.frames.length);
  useEffect(()=>{
    const requested=query.get("openPixel");
    if(!requested||opened.current===requested||!canEdit||switching||!a||
      a.assetId!==query.get("assetId")||a.revisionId!==requested)return;
    opened.current=requested;setEditing(a);
  },[a,canEdit,switching,query]);
  const motion=!!(a && (a.modelFiles||selected?.slot.spec.voxel||a.preview?.kind==="animation"||selected?.slot.spec.form==="clip"));
  const key = a ? documentKey(projectId,a) : "";
  const view=views[key]??"canvas";
  const setView=(value:string)=>setViews(before=>({...before,[key]:value}));
  const scale = scales[key] ?? 1;
  const zoom = (value:number) => setScales(prev=>({...prev,[key]:Math.max(.5,Math.min(5,value))}));
  const ref = summary?.running ? summary.previewRef : undefined;
  const [hidden,setHidden] = useState("");
  useEffect(()=>{
    if(!ref)return;
    const timer=setTimeout(()=>setHidden(ref.previewId),Math.max(0,Date.parse(ref.expiresAt)-Date.now()));
    return ()=>clearTimeout(timer);
  },[ref?.previewId,ref?.expiresAt]);
  const outputs = items.filter(i=>i.artifact);
  const index = outputs.findIndex(i=>i.artifact?.revisionId===a?.revisionId);
  const start = Math.max(0,Math.min(outputs.length-5,index - 2));
  const prev = versions.find(i=>i.artifact && i.artifact.revisionId!==a?.revisionId);
  const revision=thread?.selected;
  const displayed=revision?.files.find(f=>f.fileKey==="prop")?.id??a?.fileId;
  const other=thread && revision ? (thread.active?.id===revision.id?thread.parent:thread.active) : undefined;
  const reference=other?.files.find(f=>f.fileKey==="prop")?.id??prev?.artifact?.fileId;
  const [difference,setDifference]=useState(false);
  const name = selected?.slot.spec.name ?? t("新素材","New asset");
  const studioHref=query.get("creationId")?"/studio/projects/"+encodeURIComponent(projectId)+"/scope?creationId="+encodeURIComponent(query.get("creationId")!):canvasLink(path,query,true)+"&layout=studio";
  const trigger=useRef<HTMLElement|null>(null);
  const drawer=useRef<HTMLElement>(null);
  function dismiss(){
    setPanel(null);
    trigger.current?.focus({preventScroll:true});
    trigger.current=null;
  }
  function toggle(value:typeof panel){
    if(panel===value)return dismiss();
    trigger.current=document.activeElement instanceof HTMLElement?document.activeElement:null;
    setPanel(value);
  }
  useEffect(()=>{
    if(panel==="assets"||panel==="details")drawer.current?.querySelector("button")?.focus({preventScroll:true});
  },[panel]);
  const restored=useRef(false);
  useEffect(()=>{
    if(!outputs.length||restored.current)return;
    restored.current=true;
    if(["batchId","slotId","assetId","runId","creationId","planId","targetKey"].some(k=>query.has(k))||summary?.running)return;
    try{
      const saved=localStorage.getItem("pf:last-output:"+projectId);
      const item=outputs.find(v=>v.artifact?.revisionId===saved);
      if(item)choose(item);
    }catch{}
  },[outputs,query,projectId,summary?.running,choose]);
  useEffect(()=>{

    function close(e:KeyboardEvent){ if(e.key==="Escape"&&!document.querySelector(".v2-editor[open]"))dismiss(); }
    window.addEventListener("keydown",close);
    return ()=>window.removeEventListener("keydown",close);
  },[]);
  function select(item:Variant){
    setDifference(false);
    try{localStorage.setItem("pf:last-output:"+projectId,item.artifact!.revisionId)}catch{}
    choose(item);dismiss();
  }
  const tile = (item:Variant,long=false)=> <button key={item.id+item.artifact!.revisionId}
    aria-label={item.slot.spec.name+" · "+item.slot.spec.variant.label} title={item.slot.spec.name}
    aria-pressed={a?.revisionId===item.artifact!.revisionId} onClick={()=>select(item)}>
    <img alt="" loading="lazy" src={media(projectId,item.artifact!.fileId)}/>
    {long && <span>{item.slot.spec.name} · {item.slot.spec.variant.label}</span>}</button>;
  return <div className="pf-v2" data-dark={dark} data-panel={panel} aria-label={t("创作画布","Creative canvas")} role="region">
    <header>
      <Link href={studioHref} title={t("返回 Agent 工作台","Back to Agent workbench")} aria-label={t("返回 Agent 工作台","Back to Agent workbench")}>
        <img src="/home/mark.svg" width="30" height="30" alt=""/>PixelForge</Link>
      <button onClick={()=>toggle("assets")}><span>{summary?.project.name} / </span>{name}<Icon name="chevron-down"/></button>
      <button className="v2-theme" title={t("切换主题","Switch theme")} aria-label={t("切换主题","Switch theme")} aria-pressed={dark} onClick={()=>{
        toggleTheme();
      }}><Icon name="palette"/></button>
      <button onClick={()=>toggle("details")} aria-expanded={panel==="details"}><Icon name="download"/>{t("详情与导出","Details & export")}</button>
    </header>
    <div className="v2-space">
      <div className="v2-ruler" aria-hidden="true"/>
      <div className="v2-float v2-tabs">
        {(["canvas","compare","scene"] as const).map((v,i)=><button key={v} aria-pressed={view===v}
          disabled={v==="compare"&&!reference} onClick={()=>setView(v)}>{[t("画布","Canvas"),t("对比","Compare"),t("场景","Scene")][i]}</button>)}
        {view==="compare"&&reference&&<button aria-pressed={difference} onClick={()=>setDifference(!difference)}>{t("差异","Diff")}</button>}
        {revision&&<button onClick={()=>toggle("details")}>V{revision.number} · {revision.active?t("当前","Active"):revision.status==="candidate"?t("候选","Draft"):t("历史","History")}</button>}
      </div>
      <div className="v2-stage" data-view={view} data-grid={grid}>
        {motion && selected && panel!=="details" && view!=="compare" ?
          <div className="v2-motion" key={key+view+displayed}><MotionStage positions={positions.current} item={revision && a && displayed ? {...selected,artifact:{...a,fileId:displayed,revisionId:revision.id}} : selected} items={outputs} choose={select} scene={view==="scene"}/></div>
          : a ? <div key={key} className="v2-art" data-diff={view==="compare"&&!!reference&&difference} style={{transform:"scale("+scale+")"}}>
          {view==="compare"&&reference&&<img alt={t("其他版本","Other version")} src={media(projectId,reference)}/>}
          <img src={media(projectId,displayed!)} alt={name} onLoad={e=>{if(!motion&&!thread&&localTools)sample(e.currentTarget,displayed!)}} onError={e=>{e.currentTarget.alt=t("预览不可用，请打开详情","Preview unavailable. Open details")}}/>
        </div> : query.get("creationId") ? null : summary?.running&&progress ? <PixelForgeWait label={progress}/> : <div className="v2-empty"><Icon name="sparkles"/><h1>{progress||t("想画点什么？","What would you like to make?")}</h1>
          {!progress&&<p>{t("试试「一瓶带金色瓶塞的蓝色药水」","Try a blue potion with a golden stopper")}</p>}</div>}
      </div>
      {query.get("creationId") ? <CanvasJob compact={!!a} key={query.get("creationId")} id={query.get("creationId")!}/> : progress&&a&&<output className="v2-progress">{summary?.running?<PixelForgeWait compact label={progress}/>:progress}</output>}
      {ref && ref.previewId!==hidden && <figure className="v2-float v2-draft" key={ref.previewId}>
        <img alt={t("生成中间稿","Generation draft")} data-sha256={ref.sha256}
          src={"/api/v1/projects/"+encodeURIComponent(projectId)+"/generation/previews/"+encodeURIComponent(ref.previewId)}
          onError={()=>setHidden(ref.previewId)}/>
        <figcaption>{t("中间稿 · 未定稿","Work in progress")}</figcaption>
      </figure>}
      {displayed&&swatches?.id===displayed&&swatches.colors.length>0&&!ref&&!motion&&!thread&&selected?.slot.spec.form==="still"&&
        <div className="v2-float v2-swatches" aria-label={t("图片取色","Image colors")}>
          <Icon name="palette"/>
          {swatches.colors.map(color=><button key={color} title={color} aria-label={t("用此颜色编辑 ","Edit with ")+color}
            disabled={switching} style={{background:color}} onClick={()=>{setInk(color);setEditing(a!)}}/>)}
        </div>}
      {editing && <PixelEditor key={editing.revisionId} frame={editing.preview?.kind==="animation"?0:undefined} unavailable={a?.revisionId!==editing.revisionId} sessions={session.current} asset={editing} ink={ink} close={()=>setEditing(undefined)}/>}
      <div className="v2-float v2-tools">
        {thread && <button aria-label={t("部件与版本","Parts and versions")} onClick={()=>toggle("details")}><Icon name="edit"/></button>}
        {canEdit &&
          <button disabled={switching} aria-label={t("像素编辑","Pixel editor")} onClick={()=>setEditing(a!)}><Icon name="edit"/></button>}
        <button aria-label={t("素材库","Assets")} onClick={()=>toggle("assets")}><Icon name="layers"/></button>
        <button aria-label={t("适应窗口","Fit")} onClick={()=>zoom(1)}><Icon name="scan"/></button>
        <button aria-label={t("网格","Grid")} aria-pressed={grid} onClick={()=>setGrid(!grid)}><Icon name="grid"/></button>
        <button aria-label={t("返回 Agent 工作台","Back to Agent workbench")} onClick={()=>location.assign(studioHref)}><Icon name="sidebar-expand"/></button>
      </div>
      <div className="v2-float v2-dock">{outputs.slice(start,start+5).map(o=>tile(o))}
        <button aria-label={t("更多素材","More assets")} onClick={()=>toggle("assets")}>＋</button></div>
      {(!motion||view==="compare")&&<div className="v2-float v2-scale"><button aria-label={t("缩小","Zoom out")} onClick={()=>zoom(scale/1.25)}>−</button>
        <button onClick={()=>zoom(1)}>{Math.round(scale*100)}%</button>
        <button aria-label={t("放大","Zoom in")} onClick={()=>zoom(scale*1.25)}>＋</button></div>}
      <div className="v2-float v2-prompt"><button className="v2-expand" onClick={()=>toggle("command")} aria-expanded={panel==="command"}>
        <Icon name="sparkles"/>{t("创作指令","Instructions")}</button>{composer}</div>
      {(panel==="details"||panel==="assets")&&<aside ref={drawer} className="v2-float v2-sheet">
        <button onClick={dismiss} aria-label={t("关闭","Close")}><Icon name="close"/></button>
        {panel==="details"?details:<><h2>{t("项目素材","Assets")} · {outputs.length}</h2>
          {outputs.slice(offset,offset+12).map(o=>tile(o,true))}
          <button disabled={!offset} onClick={()=>setOffset(offset-12)}>{t("上一页","Previous")}</button>
          <button disabled={offset+12>=outputs.length} onClick={()=>setOffset(offset+12)}>{t("下一页","Next")}</button></>}
      </aside>}
    </div>
  </div>;
}

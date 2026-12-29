"use client";
import { useEffect, useState, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import Link from "next/link";
import { WorkspaceIcon as Icon } from "../../../../shared/ui/workspace-icon";
import { media, useProjectWorkspace } from "../../project-shell";
import type { Variant } from "../../types";
import { canvasLink, documentKey } from "./policy";
import "./canvas.css";
import { MotionStage } from "./motion-stage";
import { PixelEditor } from "./pixel-editor";
import { CanvasJob } from "./canvas-job";

import type { Thread } from '../edit-thread';

type Props = {
  thread?:Thread;
  items: Variant[]; selected?: Variant; choose: (item: Variant) => void;
  composer: ReactNode; details: ReactNode; progress: string; versions: Variant[];
};

export function CanvasWorkbench({thread,items, selected, choose, composer, details, progress, versions}: Props) {
  const [editing,setEditing]=useState("");
  const { projectId, summary, t, localTools } = useProjectWorkspace();
  const path = usePathname(), query = useSearchParams();
  const [dark,setDark] = useState(false);
  const [panel,setPanel] = useState<"details"|"assets"|"command"|null>(null);
  const [offset,setOffset] = useState(0);
  const [view,setView] = useState("canvas");
  const [grid,setGrid] = useState(false);
  const [scales,setScales] = useState<Record<string,number>>({});
  const a = selected?.artifact;
  const motion=!!(a && (a.modelFiles||selected?.slot.spec.voxel||a.preview?.kind==="animation"||selected?.slot.spec.form==="clip"));
  const key = a ? documentKey(projectId,a) : "";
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
  const toggle = (value:typeof panel)=>setPanel(p=>p===value?null:value);
  useEffect(()=>{
    try { setDark(localStorage.getItem("pf:canvas-theme")==="dark"); } catch {}
    function close(e:KeyboardEvent){ if(e.key==="Escape")setPanel(null); }
    window.addEventListener("keydown",close);
    return ()=>window.removeEventListener("keydown",close);
  },[]);
  function select(item:Variant){
    setDifference(false);
    choose(item);setPanel(null);setView("canvas");
  }
  const tile = (item:Variant,long=false)=> <button key={item.id+item.artifact!.revisionId}
    aria-label={item.slot.spec.name+" · "+item.slot.spec.variant.label} title={item.slot.spec.name}
    aria-pressed={a?.revisionId===item.artifact!.revisionId} onClick={()=>select(item)}>
    <img alt="" loading="lazy" src={media(projectId,item.artifact!.fileId)}/>
    {long && <span>{item.slot.spec.name} · {item.slot.spec.variant.label}</span>}</button>;
  return <div className="pf-v2" data-dark={dark} data-panel={panel} aria-label={t("创作画布","Creative canvas")} role="region">
    <header>
      <Link href={canvasLink(path,query,false)} title={t("返回经典工作台","Classic workbench")} aria-label={t("返回经典工作台","Classic workbench")}>
        <img src="/home/mark.svg" width="30" height="30" alt=""/>PixelForge</Link>
      <button onClick={()=>toggle("assets")}><span>{summary?.project.name} / </span>{name}<Icon name="chevron-down"/></button>
      <button className="v2-theme" title={t("切换主题","Switch theme")} aria-label={t("切换主题","Switch theme")} aria-pressed={dark} onClick={()=>{
        setDark(!dark);try{localStorage.setItem("pf:canvas-theme",dark?"light":"dark")}catch{}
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
          <div className="v2-motion" key={key+view+displayed}><MotionStage item={revision && a && displayed ? {...selected,artifact:{...a,fileId:displayed,revisionId:revision.id}} : selected} items={outputs} choose={select} scene={view==="scene"}/></div>
          : a ? <div key={key} className="v2-art" data-diff={view==="compare"&&!!reference&&difference} style={{transform:"scale("+scale+")"}}>
          {view==="compare"&&reference&&<img alt={t("其他版本","Other version")} src={media(projectId,reference)}/>}
          <img src={media(projectId,displayed!)} alt={name} onError={e=>{e.currentTarget.alt=t("预览不可用，请打开详情","Preview unavailable. Open details")}}/>
        </div> : <div className="v2-empty"><Icon name="sparkles"/><h1>{progress||t("想画点什么？","What would you like to make?")}</h1></div>}
      </div>
      {query.get("creationId") ? <CanvasJob key={query.get("creationId")} id={query.get("creationId")!}/> : progress&&a&&<output className="v2-progress">{progress}</output>}
      {ref && ref.previewId!==hidden && <figure className="v2-float v2-draft" key={ref.previewId}>
        <img alt={t("生成中间稿","Generation draft")} data-sha256={ref.sha256}
          src={"/api/v1/projects/"+encodeURIComponent(projectId)+"/generation/previews/"+encodeURIComponent(ref.previewId)}
          onError={()=>setHidden(ref.previewId)}/>
        <figcaption>{t("中间稿 · 未定稿","Work in progress")}</figcaption>
      </figure>}
      {editing && editing===key && a && <PixelEditor asset={a} close={()=>setEditing("")}/>}
      <div className="v2-float v2-tools">
        {thread && <button aria-label={t("部件与版本","Parts and versions")} onClick={()=>toggle("details")}><Icon name="edit"/></button>}
        {!thread && localTools && a && selected?.slot.spec.form==="still" && !selected.slot.spec.voxel &&
          <button aria-label={t("像素编辑","Pixel editor")} onClick={()=>setEditing(key)}><Icon name="edit"/></button>}
        <button aria-label={t("素材库","Assets")} onClick={()=>toggle("assets")}><Icon name="layers"/></button>
        <button aria-label={t("适应窗口","Fit")} onClick={()=>zoom(1)}><Icon name="scan"/></button>
        <button aria-label={t("网格","Grid")} aria-pressed={grid} onClick={()=>setGrid(!grid)}><Icon name="grid"/></button>
        <button aria-label={t("经典工作台","Classic")} onClick={()=>location.assign(canvasLink(path,query,false))}><Icon name="sidebar-expand"/></button>
      </div>
      <div className="v2-float v2-dock">{outputs.slice(start,start+5).map(o=>tile(o))}
        <button aria-label={t("更多素材","More assets")} onClick={()=>toggle("assets")}>＋</button></div>
      {(!motion||view==="compare")&&<div className="v2-float v2-scale"><button aria-label={t("缩小","Zoom out")} onClick={()=>zoom(scale/1.25)}>−</button>
        <button onClick={()=>zoom(1)}>{Math.round(scale*100)}%</button>
        <button aria-label={t("放大","Zoom in")} onClick={()=>zoom(scale*1.25)}>＋</button></div>}
      <div className="v2-float v2-prompt"><button className="v2-expand" onClick={()=>toggle("command")} aria-expanded={panel==="command"}>
        <Icon name="sparkles"/>{t("创作指令","Instructions")}</button>{composer}</div>
      {(panel==="details"||panel==="assets")&&<aside className="v2-float v2-sheet">
        <button onClick={()=>setPanel(null)} aria-label={t("关闭","Close")}><Icon name="close"/></button>
        {panel==="details"?details:<><h2>{t("项目素材","Assets")} · {outputs.length}</h2>
          {outputs.slice(offset,offset+12).map(o=>tile(o,true))}
          <button disabled={!offset} onClick={()=>setOffset(offset-12)}>{t("上一页","Previous")}</button>
          <button disabled={offset+12>=outputs.length} onClick={()=>setOffset(offset+12)}>{t("下一页","Next")}</button></>}
      </aside>}
    </div>
  </div>;
}

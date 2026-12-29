"use client";
import {useLayoutEffect,useRef,useState,type ReactNode} from "react";
import {WorkspaceIcon as Icon} from "../../../../shared/ui/workspace-icon";
import "./studio.css";

type Translate=(cn:string,en:string)=>string;
export type StudioItem={id:string;name:string;type:number;thumb:ReactNode};
export type LayoutProps={
  t:Translate; project:string; dark?:boolean; items:StudioItem[]; selected?:StudioItem;
  recent?:StudioItem[];more?:ReactNode;plain?:boolean; choose?:(item:StudioItem)=>void;
  entry?:ReactNode;sample?:ReactNode;stage?:ReactNode; timeline?:ReactNode; tools?:ReactNode; meta?:string; colors?:string[];
  version?:string; versionStatus?:string; versions?:ReactNode; messages?:ReactNode; status?:ReactNode; conversions?:ReactNode; actions?:ReactNode;
  quick?:(text:string)=>void; save?:()=>void; dock:ReactNode; kind?:number; onNew?:(kind?:number)=>void;
  compare?:boolean; onCompare?:(value:boolean)=>void;
};
export function StudioLayout(p:LayoutProps){
 const {t,selected:item}=p;

 const [drawer,setDrawer]=useState<"assets"|"details">();
 const trigger=useRef<HTMLElement|null>(null);
 const panel=useRef<HTMLElement|null>(null);

 const types=[t("3D 体素","3D voxel"),t("2D 精灵","2D sprite"),t("动画","Animation")];

 function close(){setDrawer(undefined)}
 function open(which:typeof drawer,button:HTMLElement){trigger.current=button;setDrawer(which)}
 useLayoutEffect(()=>{
   if(!drawer){trigger.current?.focus();trigger.current=null;return;}
   panel.current?.querySelector("button")?.focus();
   const resize=()=>setDrawer(undefined);
   window.addEventListener("resize",resize);
   return ()=>window.removeEventListener("resize",resize);
 },[drawer]);
 function side(which:typeof drawer){
   return {className:drawer===which?"drawer":"",ref:drawer===which?panel:undefined,inert:!!drawer&&drawer!==which};
 }
 const dismiss=<button className="ws-dismiss" aria-label={t("关闭","Close")} onClick={close}><Icon name="close"/></button>;
 function pick(o:StudioItem){if(drawer)close();p.choose?.(o)}

 return <div className={"pf-studio-lab"+(p.dark?" dark":"")} role="region" aria-label={t("Agent 工作台","Agent workspace")}
 onKeyDown={e=>{
   if(!drawer)return;
   if(e.key==="Escape")close();
   if(e.key==="Tab"){
     const focus=[...panel.current!.querySelectorAll<HTMLElement>("button:not(:disabled),select:not(:disabled),a[href],summary")].filter(n=>n.offsetWidth);
     if(document.activeElement===focus[e.shiftKey?0:focus.length-1]){e.preventDefault();focus[e.shiftKey?focus.length-1:0]?.focus()}
   }
 }}>
 <header className="ws-bar" lang={t("zh-CN","en")} inert={!!drawer}>
 <h1><Icon name="sparkles"/>{t("Agent 工作台","Agent workspace")}</h1>
 <button className="ws-project" aria-expanded={drawer==="assets"} onClick={e=>open("assets",e.currentTarget)}><Icon name="layers"/>{t("素材","Assets")}</button>
 {item&&<span className="ws-current" title={item.name}>{item.name}</span>}
 <i/>
 {p.entry}
 <button className="mobile" aria-expanded={drawer==="details"} onClick={e=>open("details",e.currentTarget)}><Icon name="settings"/>{t("详情","Details")}</button>
 <button className="ws-primary" disabled={!p.save} onClick={p.save}><Icon name="download"/>{t("导出","Export")}</button>
 </header>
 <div className="ws-body">
 <aside {...side("assets")}>{dismiss}
 <button className="full ws-primary" onClick={()=>{if(drawer)close();p.onNew?.();}}>＋　{t("新建素材","New asset")}</button>
 <label>{t("项目素材","Assets")}</label>
 {p.items.map(o=><button key={o.id} title={o.name} aria-pressed={item?.id===o.id} className={"item"+(item?.id===o.id?" active":"")} onClick={()=>pick(o)}>{o.thumb}<span>{o.name}<small>{types[o.type]}</small></span></button>)}
 {p.more}<hr/><label>{t("最近会话","Recent conversations")}</label>
 {p.recent?.map(o=><button key={o.id} className="ws-target" style={{maxWidth:"100%"}} onClick={()=>pick(o)}><Icon name="clock"/> {o.name}</button>)}
 </aside>
 <section className={p.plain?"plain":""} inert={!!drawer}><nav><div className="row panel">
 <button aria-pressed={!p.compare} className={!p.compare?"active":""} onClick={()=>p.onCompare?.(false)}>{t("预览","Preview")}</button>
 <button aria-pressed={!!p.compare} disabled={!p.onCompare} className={p.compare?"active":""} onClick={()=>p.onCompare?.(true)}>{t("对比原版","Compare")}</button>
 </div><i/><div className="row panel">{p.tools??<><button disabled><Icon name="grid"/></button><button disabled>−</button><small>100%</small><button disabled>＋</button><button disabled><Icon name="scan"/></button></>}</div></nav>
 {p.stage??<div className="ws-stage center"><div className="ws-empty"><h2>{t("想画点什么？","What will you create?")}</h2>{types.map((text,i)=><button key={text} aria-pressed={p.kind===i} className={p.kind===i?"active":""} onClick={()=>p.onNew?.(i)}>{text}</button>)}{p.sample}</div></div>}
 {p.timeline}
 {p.dock}
 {p.status}
 </section>
 <aside {...side("details")}>{dismiss}
 <div className="row"><b style={{overflowWrap:"anywhere"}}>{item?.name??t("新素材","New asset")}</b><i/>{p.version&&<span className="tag" style={{whiteSpace:"nowrap"}} aria-live="polite">{p.version} {p.versionStatus}</span>}</div><p>{p.meta}</p>
 <label>{t("主要色彩","Palette")}</label><div className="row">{p.colors?.map(k=><div className="swatch" key={k} title={k} style={{backgroundColor:k}}/>)}</div>
 <label>{t("快速修改","Quick edit")}</label><div className="row">{[t("暖橙","Amber"),t("冰蓝","Ice blue"),t("镜像","Flip")].map(s=><button key={s} className="tile" disabled={!p.quick} onClick={()=>{if(drawer)close();p.quick?.(s)}}>{s}</button>)}</div>
 {p.conversions}
 <hr/><div className="row" style={{flexWrap:"wrap"}}><b>{t("版本记录","Versions")}</b><i/>{p.versions}</div><hr/>
 <div className="row" style={{color:"var(--accent)"}}><img src="/home/mark.svg" width="21" alt=""/><b>Forge Agent</b><i/></div>
 <div className="ws-history" aria-live="polite">{p.messages}</div>{p.actions}
 </aside></div></div>
}

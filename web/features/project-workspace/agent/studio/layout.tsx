"use client";
import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from "react";
import {WorkspaceIcon as Icon} from "../../../../shared/ui/workspace-icon";
import "./studio.css";

type Translate=(cn:string,en:string)=>string;
export type StudioItem={id:string;name:string;type:number;thumb:ReactNode};
export type LayoutProps={
  t:Translate; project:string; back:string; items:StudioItem[]; selected?:StudioItem;
  recent?:StudioItem[];more?:ReactNode;plain?:boolean; choose?:(item:StudioItem)=>void;
  stage?:ReactNode; timeline?:ReactNode; tools?:ReactNode; meta?:string; colors?:string[];
  version?:string; versions?:ReactNode; messages?:ReactNode; status?:ReactNode; actions?:ReactNode;
  quick?:(text:string)=>void; save?:()=>void; dock?:ReactNode; onNew?:(kind?:number)=>void;
  compare?:boolean; onCompare?:(value:boolean)=>void;
};
export function StudioLayout(p:LayoutProps){
 const {t,selected:item}=p;
 const [dark,setDark]=useState(false);
 const [drawer,setDrawer]=useState<"assets"|"details">();
 const trigger=useRef<HTMLElement|null>(null);
 const panel=useRef<HTMLElement|null>(null);
 const entry=useRef<HTMLTextAreaElement>(null);
 const [kind,setKind]=useState(0);
 const types=[t("3D 体素","3D voxel"),t("2D 精灵","2D sprite"),t("动画","Animation")];
 useEffect(()=>{try{setDark(localStorage.getItem("pf:canvas-theme")==="dark")}catch{}},[]);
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
 const dismiss=<button className="ws-dismiss" aria-label={t("关闭","Close")} onClick={close}>✕</button>;
 function pick(o:StudioItem){if(drawer)close();p.choose?.(o)}
 const sample=item?(item.type===0?t("屋顶换成暖橙色","Warm orange roof"):t("换成冰蓝色","Ice blue")):t("生成红色跑车","Make a red car");
 return <div className={"pf-studio-lab"+(dark?" dark":"")} role="region" aria-label={t("Agent 工作台","Agent workspace")}
 onKeyDown={e=>{
   if(!drawer)return;
   if(e.key==="Escape")close();
   if(e.key==="Tab"){
     const focus=[...panel.current!.querySelectorAll<HTMLElement>("button:not(:disabled),select:not(:disabled),a[href]")].filter(n=>n.offsetWidth);
     if(document.activeElement===focus[e.shiftKey?0:focus.length-1]){e.preventDefault();focus[e.shiftKey?focus.length-1:0]?.focus()}
   }
 }}>
 <header inert={!!drawer}>
 <a className="ws-brand" href="/studio" aria-label="PixelForge"><img src="/icons/pixelforge.svg" alt="" width="30"/><strong>PixelForge</strong></a>
 <button className="ws-project" title={p.project} onClick={e=>{if(matchMedia("(max-width:780px)").matches)open("assets",e.currentTarget);else location.assign("/studio")}}><Icon name="folder"/>{p.project}</button>
 <small className="wide">/　{t("Agent 工作台","Agent workspace")}</small><a className="tag wide" href={p.back}>{t("经典版","Classic")}</a><i/>
 <button className="mobile" onClick={e=>open("details",e.currentTarget)}><Icon name="settings"/>{t("详情","Details")}</button>
 <button onClick={()=>{setDark(!dark);try{localStorage.setItem("pf:canvas-theme",dark?"light":"dark")}catch{}}}>{dark?"☀　"+t("浅色","Light"):"◐　"+t("深色","Dark")}</button>
 <button className="ws-primary" disabled={!p.save} onClick={p.save}><Icon name="download"/>{t("导出","Export")}</button>
 </header>
 <div className="ws-body">
 <aside {...side("assets")}>{dismiss}
 <button className="full ws-primary" onClick={()=>{if(drawer)close();p.onNew?.();entry.current?.focus()}}>＋　{t("新建素材","New asset")}</button>
 <label>{t("项目素材","Assets")}</label>
 {p.items.map(o=><button key={o.id} title={o.name} aria-pressed={item?.id===o.id} className={"item"+(item?.id===o.id?" active":"")} onClick={()=>pick(o)}>{o.thumb}<span>{o.name}<small>{types[o.type]}</small></span></button>)}
 {p.more}<hr/><label>{t("最近会话","Recent conversations")}</label>
 {p.recent?.map(o=><button key={o.id} className="ws-target" style={{maxWidth:"100%"}} onClick={()=>pick(o)}><Icon name="clock"/> {o.name}</button>)}
 </aside>
 <section className={p.plain?"plain":""} inert={!!drawer}><nav><div className="row panel">
 <button className={!p.compare?"active":""} onClick={()=>p.onCompare?.(false)}>{t("预览","Preview")}</button>
 <button disabled={!p.onCompare} className={p.compare?"active":""} onClick={()=>p.onCompare?.(true)}>{t("对比原版","Compare")}</button>
 </div><i/><div className="row panel">{p.tools??<><button disabled><Icon name="grid"/></button><button disabled>−</button><small>100%</small><button disabled>＋</button><button disabled><Icon name="scan"/></button></>}</div></nav>
 {p.stage??<div className="ws-stage center"><div className="ws-empty"><h2>{t("想画点什么？","What will you create?")}</h2>{types.map((text,i)=><button key={text} className={kind===i?"active":""} onClick={()=>{setKind(i);p.onNew?.(i);entry.current?.focus()}}>{text}</button>)}</div></div>}
 {p.timeline}
 {p.dock??<footer><div className="row"><button className="active ws-target">{item?t("修改 · ","Edit · ")+item.name:t("新建素材","New asset")}</button><button>＋ {t("新建","New")}</button><i/><select aria-label={t("素材类型","Type")} value={item?.type??kind} onChange={e=>setKind(+e.target.value)} disabled={!!item}>{types.map((text,i)=><option key={text} value={i}>{text}</option>)}</select></div>
 <textarea ref={entry} aria-label={t("创作需求","Prompt")} placeholder={item?t("想怎么修改？试试换成红色、冰蓝色或水平镜像…","Describe changes…"):t("描述新素材…","Describe a new asset…")}/>
 <div className="row"><button className="tile" onClick={()=>{if(entry.current){entry.current.value=sample;entry.current.focus()}}}><Icon name="sparkles"/>{sample}</button><i/><small>{t("只读预览","Preview only")}</small><button aria-disabled="true" className="ws-primary">{item?t("修改 ↑","Edit ↑"):t("生成 ↑","Create ↑")}</button></div></footer>}
 {p.status}
 </section>
 <aside {...side("details")}>{dismiss}
 <div className="row"><b style={{overflowWrap:"anywhere"}}>{item?.name??t("新素材","New asset")}</b><i/>{p.version&&<span className="tag">{p.version}</span>}</div><p>{p.meta}</p>
 <label>{t("主要色彩","Palette")}</label><div className="row">{p.colors?.map(k=><div className="swatch" key={k} title={k} style={{backgroundColor:k}}/>)}</div>
 <label>{t("快速修改","Quick edit")}</label><div className="row">{[t("暖橙","Amber"),t("冰蓝","Ice blue"),t("镜像","Flip")].map(s=><button key={s} className="tile" disabled={!p.quick} onClick={()=>{if(drawer)close();p.quick?.(s)}}>{s}</button>)}</div>
 <hr/><div className="row"><b>{t("版本记录","Versions")}</b><i/>{p.versions}</div><hr/>
 <div className="row" style={{color:"var(--accent)"}}><img src="/icons/pixelforge.svg" width="21" alt=""/><b>Forge Agent</b><i/></div>
 <div className="ws-history" aria-live="polite">{p.messages}</div>{p.actions}
 </aside></div></div>
}

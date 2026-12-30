"use client";
import { formatMessage } from "../../../../shared/i18n/locale";
import {memo,type ReactNode,useEffect,useLayoutEffect,useRef,useState,type PointerEvent as Pointer} from "react";
import {WorkspaceIcon as Icon} from "../../../../shared/ui/workspace-icon";
import {downloadIssue} from "../../../../shared/assets/download-file";
import {media,useProjectWorkspace} from "../../project-shell";
import type {Variant} from "../../types";
import {Cell,useSheet} from "./sheet";
import {PixelForgeWait} from "../../creation/pixel-forge";
import {layered} from "../edit-thread";
import {exportScene,requireSceneRevision} from "./scene-export";
import {useSceneDraft, validLayer, type Layer} from "./scene-draft";
import {PixelEditor,type PixelSession} from "../canvas/pixel-editor";
import "./scene.css";

type Item=Variant & {artifact:NonNullable<Variant["artifact"]>};
type Props={dock:ReactNode;status:ReactNode;waiting?:string|null;items:Variant[];initial?:{revisionId:string;frame?:number};close:()=>void;go:(item:Item,frame:number)=>void;sessions:Map<string,PixelSession>;busy:boolean};
type Retouch={item:Item;layer:Layer;trigger:HTMLElement};
function canRetouch(item:Item){
 return !layered(item)&&!item.artifact.modelFiles&&
   (item.slot.spec.form==="still"||item.artifact.preview?.kind==="animation");
}
const Picture=memo(function Picture({item,frame}:{item:Item;frame:number}){
 const {projectId,t}=useProjectWorkspace();
 const {sheet,failed,retry}=useSheet(projectId,item.artifact);
 if(failed)return <button onClick={retry}>{t("重试","Retry")}</button>;
 return sheet?<Cell sheet={sheet} index={frame%sheet.frames.length}/>:<span>…</span>;
});
export function Scene({items,initial,close,go,dock,status,waiting,sessions,busy}:Props){
 const {base,projectId,t,dark,toggleTheme,offline,localTools,summary}=useProjectWorkspace();
 const records=new Map(items.filter((v):v is Item=>!!v.artifact&&v.status==="passed").map(v=>[v.artifact.revisionId,v]));
 function make({artifact}:Item,x=0,y=0):Layer{
  const frame=initial?.revisionId===artifact.revisionId?initial.frame:undefined;
  return {id:crypto.randomUUID(),asset:artifact.assetId,revision:artifact.revisionId,
   x,y,width:artifact.modelFiles?320:160,frame:frame??(artifact.modelFiles?1:0),flip:false,locked:false,hidden:false};
 }
 const pending=useRef<AbortController|null>(null);
 const [saving,save]=useState(false);
 const dialog=useRef<HTMLDialogElement>(null),board=useRef<HTMLDivElement>(null);
 const [notice,warn]=useState("");
 const [checking,check]=useState<Retouch>();
 const [editing,edit]=useState<Retouch>();
 const resume=useRef<HTMLElement|null>(null);
 const draft=useSceneDraft(projectId,()=>{
  const item=initial&&records.get(initial.revisionId);
  if(initial&&!item)warn(t("此版本不在画布素材中，请从素材面板添加已采用的版本","This revision is unavailable. Add an approved version from Assets."));
  return item?[make(item)]:[];
 });
 const {layers,set,issue}=draft;
 const past=useRef<Layer[][]>([]),future=useRef<Layer[][]>([]);
 const [ids,select]=useState<string[]>([]);
 const picked=layers.filter(n=>ids.includes(n.id)&&!n.locked&&!n.hidden&&source(n));
 const active=picked.at(-1);
 function source(n:Layer){
  const item=records.get(n.revision);return item?.artifact.assetId===n.asset?item:undefined;
 }
 const [library,show]=useState(false),[properties,inspect]=useState(false),[focus,hide]=useState(false);
 const [expanded,expand]=useState(false);
 const [reference,changeReference]=useState(""),[color,shade]=useState("#283648");
 const picker=useRef<HTMLInputElement>(null);
 const [compact,shrink]=useState(false);
 useEffect(()=>()=>{if(reference)URL.revokeObjectURL(reference)},[reference]);
 async function readReference(file:File){
  const message=t("请选择 5 MB 内、最多 1600 万像素的 PNG、JPEG 或 WebP","Use PNG, JPEG or WebP up to 5 MB and 16 MP");
  if(file.size>5242880||!["image/png","image/jpeg","image/webp"].includes(file.type)){warn(message);return}
  const url=URL.createObjectURL(file);
  try{
   const img=new Image();img.src=url;await img.decode();
   if(!dialog.current?.open||img.naturalWidth*img.naturalHeight>16000000)throw Error();
   changeReference(url);bg("reference");warn("");
  }catch{URL.revokeObjectURL(url);warn(message)}
 }
 const [camera,view]=useState({x:0,y:0,z:1});
 const [snap,align]=useState(false),[background,bg]=useState("dots");
 const [marquee,box]=useState(false),[area,mark]=useState<number[]>();
 const drag=useRef<{id:number;x:number;y:number;before:Layer[];start:Layer[];ids:string[];pan?:boolean;box?:boolean;camera:typeof camera}|null>(null);
 const space=useRef(false);
 // Retain the scene tree, including camera, undo history and local reference.
 // Only one native modal owns keyboard input at a time.
 useLayoutEffect(()=>{
  if(editing)return;
  const node=dialog.current!;
  node.showModal();
  const trigger=resume.current;
  resume.current=null;
  if(trigger)(trigger.isConnected&&!trigger.matches(":disabled")?trigger:board.current)?.focus({preventScroll:true});
  return ()=>node.close();
 },[editing]);
 useLayoutEffect(()=>{
  if(focus)dialog.current?.querySelector<HTMLButtonElement>(".sc-exit")?.focus();
 },[focus]);
 function leaveFocus(){hide(false);board.current?.focus({preventScroll:true})}
 useEffect(()=>{if(expanded)dialog.current?.querySelector("textarea")?.focus()},[expanded]);
 function persist(next:Layer[]){
  warn("");draft.persist(next);
 }
 function canLeave(){
  return draft.canLeave()||window.confirm(t("此画布只保留在内存中。离开并放弃修改？","This canvas only exists in memory. Leave and discard your changes?"));
 }
 function loadSaved(){
  if(drag.current||!draft.loadSaved())return;
  past.current=[];future.current=[];select([]);check(undefined);warn("");center();
  board.current?.focus({preventScroll:true});
 }
 function commit(next:Layer[],before=layers){
  if(next.length>100||!next.every(validLayer)){set(before);warn(t("超出范围或 100 个图层限制","Outside limits or over 100 layers"));return}
  if(JSON.stringify(before)===JSON.stringify(next))return;
  past.current=[...past.current.slice(-39),before];future.current=[];persist(next);
 }
 function travel(redo=false){
  const from=redo?future:past,to=redo?past:future,next=from.current.pop();
  if(next){to.current.push(layers);select([]);persist(next)}
 }
 function insert(item:Item,x?:number,y?:number){
  if(layers.length>=100){warn(t("最多 100 个图层","100 layer limit"));return}
  const n=make(item,Math.round(x??-camera.x/camera.z),Math.round(y??-camera.y/camera.z));
  // Clicks prefer a free slot near the viewport center. Drops keep the exact user position.
  if(x===undefined&&board.current){
   const halfWidth=board.current.clientWidth/(2*camera.z)-n.width/2;
   const halfHeight=board.current.clientHeight/(2*camera.z)-n.width/2-60/camera.z;
   const visible=layers.filter(o=>!o.hidden);
   const offsets=[0,...visible.flatMap(o=>{
     const gap=(o.width+n.width)/2+16;
     return [o.x-n.x+gap,o.x-n.x-gap];
   })].sort((a,b)=>Math.abs(a)-Math.abs(b));
   const free=offsets.find(dx=>Math.abs(dx)<=halfWidth&&halfHeight>=0&&visible.every(o=>
     Math.max(Math.abs(n.x+dx-o.x),Math.abs(n.y-o.y))>=(o.width+n.width)/2+16));
   if(free!==undefined)n.x+=Math.round(free);
  }
  expand(false);commit([...layers,n]);select([n.id]);
  if(innerWidth<=900)show(false);
 }
 function patch(n:Layer,delta:Partial<Layer>){commit(layers.map(o=>o===n?{...o,...delta}:o))}
 function remove(){commit(layers.filter(n=>!picked.includes(n)));select([])}
 function duplicate(){
  const copies=picked.map(n=>({...n,x:n.x+24,y:n.y+24,id:crypto.randomUUID()}));
  commit([...layers,...copies]);select(copies.map(n=>n.id));
 }
 function relative(clientX:number,clientY:number){
  const r=board.current!.getBoundingClientRect();return [clientX-r.x-r.width/2,clientY-r.y-r.height/2] as const
 }
 function zoom(factor:number,x=0,y=0){
  const z=Math.min(16,Math.max(.125,camera.z*factor));
  view({z,x:x-(x-camera.x)*z/camera.z,y:y-(y-camera.y)*z/camera.z})
 }
 function down(e:Pointer<HTMLDivElement>){
  if(drag.current||e.button>1||(e.target as Element).closest("button"))return;
  const hit=(e.target as Element).closest<HTMLElement>("[data-layer]")?.dataset.layer;
  const node=layers.find(n=>n.id===hit&&!n.locked),pan=space.current||e.button===1;
  const selecting=!pan&&(marquee||(!node&&e.shiftKey));
  let selected=ids,start=layers;
  if(!pan&&!selecting){
   if(!node)selected=[];
   else if(e.shiftKey)selected=ids.includes(node.id)?ids.filter(id=>id!==node.id):[...ids,node.id];
   else if(!ids.includes(node.id))selected=[node.id];
   if(node&&e.altKey){
    const copies=layers.filter(n=>selected.includes(n.id)&&!n.locked&&!n.hidden).map(n=>({...n,id:crypto.randomUUID()}));
    start=[...layers,...copies];selected=copies.map(n=>n.id);set(start)
   }
   select(selected);
  }
  board.current!.focus({preventScroll:true});((e.target as Element).closest("[data-layer]")??e.currentTarget).setPointerCapture(e.pointerId);
  drag.current={id:e.pointerId,x:e.clientX,y:e.clientY,before:layers,start,ids:selected,pan:pan||(!node&&!selecting),box:selecting,camera};
 }
 function move(e:Pointer<HTMLDivElement>){
  const d=drag.current;if(!d||d.id!==e.pointerId)return;
  const x=e.clientX-d.x,y=e.clientY-d.y;
  if(d.pan)view({...d.camera,x:d.camera.x+x,y:d.camera.y+y});
  else if(d.box){const [u,v]=relative(d.x,d.y);mark([Math.min(u,u+x),Math.min(v,v+y),Math.abs(x),Math.abs(y)])}
  else{
   const round=(v:number)=>snap?Math.round(v/8)*8:Math.round(v);
   set(d.start.map(n=>d.ids.includes(n.id)&&!n.locked&&!n.hidden?{...n,x:round(n.x+x/d.camera.z),y:round(n.y+y/d.camera.z)}:n))
  }
 }
 function end(e:Pointer<HTMLDivElement>){
  const d=drag.current;if(!d||d.id!==e.pointerId)return;
  drag.current=null;
  if(e.type!=="pointerup"){set(d.before);view(d.camera)}
  else if(d.box){
   if(area){const [x,y,w,h]=area as [number,number,number,number];
    select(layers.filter(n=>!n.locked&&!n.hidden&&Math.abs(n.x*camera.z+camera.x-x-w/2)<=w/2&&Math.abs(n.y*camera.z+camera.y-y-h/2)<=h/2).map(n=>n.id))}
   box(false)
  }else if(!d.pan)commit(layers,d.before);
  mark(undefined)
 }
 function center(n?:Layer){view({x:-(n?.x??0),y:-(n?.y??0),z:1})}
 async function download(){
  if(pending.current||offline)return;
  const controller=new AbortController();pending.current=controller;save(true);warn("");
  try{await exportScene(base,projectId,layers,n=>source(n)?.artifact,controller.signal)}
  catch(error){
   if(controller.signal.aborted)return;
   const reason=error instanceof Error?error.message:"";
   warn(downloadIssue(error,t)??(
    reason==="size"||reason==="budget"?t("画布过大，请缩小图层间距或隐藏部分图层","Scene too large. Move layers closer or hide some layers."):
    reason==="approval"||reason==="stale"?t("图层版本不可用，请在图层中切换到已采用的版本","Choose an approved revision in Layers."):
    t("导出失败，请核对图层素材后重试","Check the layer images and try exporting again.")
   ));
  }
  finally{pending.current=null;save(false)}
 }
 useEffect(()=>()=>pending.current?.abort(),[]);
 const target=active&&source(active);
 const canEdit=localTools&&!offline&&!summary?.running;
 const available=canEdit&&!busy&&!saving;
 function start(item:Item,layer:Layer,trigger:HTMLElement){
  if(!available||checking||editing||drag.current||!canRetouch(item))return;
  if(item.artifact.preview?.kind==="animation"&&!item.artifact.preview.frames[layer.frame]){
   warn(t("该帧不可用，请重新选择帧","Frame unavailable. Choose another frame."));
   return;
  }
  warn("");check({item,layer,trigger});
 }
 const ready=checking&&available&&source(checking.layer)&&layers.includes(checking.layer)&&ids.includes(checking.layer.id);
 useEffect(()=>{
  if(!checking)return;
  if(!ready){check(undefined);return}
  const controller=new AbortController();
  const {signal}=controller;
  requireSceneRevision(base,projectId,checking.item.artifact,signal).then(()=>{
   if(signal.aborted)return;
   resume.current=checking.trigger;
   space.current=false;
   edit(checking);check(undefined);
  },()=>{
   if(signal.aborted)return;
   check(undefined);
   warn(t("无法核对图层版本，请重试精修或从素材中重选","Cannot verify this layer. Retry Retouch or choose another asset."));
  });
  return ()=>controller.abort();
 },[base,projectId,checking,ready]);
 const frameCount=target?.artifact;
 const total=frameCount?.modelFiles?8:frameCount?.preview?.kind==="animation"?frameCount.preview.frames.length:1;
 return <><dialog ref={dialog} className="pf-board" aria-label={t("无限画布","Canvas")} data-dark={dark} data-focus={focus}
 inert={!!editing} aria-busy={!!checking}
 onCancel={e=>{e.preventDefault();if(focus)leaveFocus();else if(canLeave())close()}}
 onKeyUp={e=>{if(e.code==="Space")space.current=false}}
 onKeyDown={e=>{
  if((e.target as HTMLElement).matches("input,select,textarea")||drag.current)return;
  if(e.key==="Delete")remove();
  if(e.key==="f")center(active);
  if(e.code==="Space"&&e.target===board.current){space.current=true;e.preventDefault()}
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="z"){e.preventDefault();travel(e.shiftKey)}
 }}>
 <header><img src="/home/mark.svg" alt="" width="26"/><strong>{t("无限画布","Canvas")}</strong>
 <button disabled={!past.current.length} onClick={()=>travel()}>{t("撤销","Undo")}</button>
 <button disabled={!future.current.length} onClick={()=>travel(true)}>{t("重做","Redo")}</button>
 <button aria-label={t("切换主题","Theme")} onClick={toggleTheme}><Icon name="palette"/></button>
 <button aria-label={t("专注模式","Focus")} onClick={()=>hide(true)}><Icon name="scan"/></button>
 <button className="rt-save" disabled={saving||offline||!layers.some(n=>!n.hidden)} onClick={download}>{saving?"…":t("导出","Export")}</button>
 <button onClick={()=>{if(canLeave())close()}}>{t("返回","Back")}</button></header>
 <div className="sc-body">
 {issue&&<div role="alert" className="sc-draft">
  <span>{issue.kind==="conflict"?formatMessage(t("另一标签页更新了画布。本页有 {0} 个图层，已保存版本有 {1} 个。","Another tab changed this canvas. This tab has {0} layers and the saved version has {1}."),layers.length,issue.count):
   issue.kind==="invalid"?t("画布草稿读取失败","Cannot read scene draft"):t("存储不可用，仅保留本次修改","Session only. Storage unavailable")}</span>
  {issue.kind==="conflict"&&<button onClick={loadSaved}>{t("载入已保存版本","Load saved version")}</button>}
  {issue.kind==="unavailable"?<button onClick={draft.retry}>{t("重试","Retry")}</button>:
   <button onClick={()=>{if(!drag.current)draft.overwrite()}}>{t("用本页版本覆盖","Overwrite with this tab")}</button>}
 </div>}
 {library&&!focus&&<div className="sc-panel" data-compact={compact}>
 <button aria-label={t("切换缩略模式","Toggle thumbnails")} aria-pressed={compact} onClick={()=>shrink(!compact)}><Icon name="list"/></button>
 <button aria-label={t("收起素材","Hide assets")} onClick={()=>show(false)}>{t("收起素材","Hide assets")} ×</button>
 {Array.from(records.values(),o=><button draggable title={o.slot.spec.name} aria-label={o.slot.spec.name} key={o.artifact.revisionId} onDragStart={e=>e.dataTransfer.setData("application/x-pf",o.artifact.revisionId)} onClick={()=>insert(o)}>
 <img alt="" loading="lazy" src={media(projectId,o.artifact.fileId)}/><span>{o.slot.spec.name}</span></button>)}
 </div>}
 <div className="sc-space" data-background={background} style={background==="reference"&&reference?{background:"url("+reference+") center/contain no-repeat"}:background==="plain"?{background:color}:undefined}>
 <div className="sc-surface" role="group" aria-label={t("画布区域","Canvas area")} tabIndex={0} ref={board} onPointerDown={down} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
 onBlur={()=>space.current=false}
 onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();const o=records.get(e.dataTransfer.getData("application/x-pf"));if(o){const [x,y]=relative(e.clientX,e.clientY);insert(o,(x-camera.x)/camera.z,(y-camera.y)/camera.z)}}}
 onWheel={e=>{if(!drag.current&&e.deltaY)zoom(e.deltaY>0?.8:1.25,...relative(e.clientX,e.clientY))}}>
 {layers.map(n=>{
  const o=source(n);if(!o||n.hidden)return null;
   return <div key={n.id} onDoubleClick={()=>canEdit&&canRetouch(o)?start(o,n,board.current!):canLeave()&&go(o,n.frame)} data-layer={n.id} data-selected={picked.includes(n)} title={o.slot.spec.name}
   style={{width:n.width*camera.z,left:"calc(50% + "+(camera.x+n.x*camera.z)+"px)",top:"calc(50% + "+(camera.y+n.y*camera.z)+"px)",transform:"translate(-50%,-50%) scaleX("+(n.flip?-1:1)+")",pointerEvents:n.locked?"none":undefined}}>
   <Picture item={o} frame={n.frame}/></div>
 })}
 {area&&<div className="sc-box" style={{left:"calc(50% + "+area[0]+"px)",top:"calc(50% + "+area[1]+"px)",width:area[2],height:area[3]}}/>}
 </div>
 {(checking||notice||layers.some(n=>!n.hidden&&!source(n)))&&<output>{checking?t("正在核对图层版本…","Checking layer revision…"):notice||t("部分图层版本不可用，请在图层中检查","Check unavailable revisions in Layers")}</output>}
 {focus?<button className="sc-exit" onClick={leaveFocus}>{t("退出专注","Exit focus")}</button>:<>
 <div className="sc-tools"><button onClick={()=>{show(!library);if(innerWidth<=900)inspect(false)}}><Icon name="folder"/>{t("素材","Assets")}</button>
 <button aria-pressed={marquee} onClick={()=>box(!marquee)}>{t("框选","Select")}</button>
 <select aria-label={t("画布背景","Background")} value={background} onChange={e=>{if(e.target.value==="reference")picker.current?.click();else bg(e.target.value)}}>
 {["dots","checker","plain","scene","reference"].map((v,i)=><option value={v} key={v}>{[t("点阵","Dots"),t("棋盘","Checker"),t("纯色","Plain"),t("场景","Scene"),t("参考图","Reference")][i]}</option>)}</select>
 {background==="plain"&&<input type="color" aria-label={t("背景颜色","Background color")} value={color} onChange={e=>shade(e.target.value)}/>}
 {background==="reference"&&<button onClick={()=>picker.current?.click()}>{t("更换","Replace")}</button>}
 {background!=="dots"&&background!=="checker"&&<small style={{alignSelf:"center",whiteSpace:"nowrap"}}>{t("背景不导出","Preview only")}</small>}
 <input hidden ref={picker} type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{const file=e.target.files?.[0];if(file)void readReference(file);e.target.value=""}}/>
 </div>
 <div className="sc-tools sc-view"><button onClick={()=>zoom(.8)}>−</button><button onClick={()=>center(active)}>{Math.round(camera.z*100)}%</button><button onClick={()=>zoom(1.25)}>＋</button>
 <button onClick={()=>{inspect(!properties);if(innerWidth<=900)show(false)}}><Icon name="layers"/>{t("图层","Layers")}</button></div>
 {waiting&&<div className="sc-busy"><PixelForgeWait label={waiting} compact={!!layers.length}/></div>}
 {status&&<div className="sc-status">{status}</div>}
 {expanded?<div className="sc-dock"><button aria-label={t("收起创作","Collapse prompt")} onClick={()=>expand(false)}>×</button>{dock}</div>:
 <div className="sc-tools sc-context">{active?<>{target&&<>
 {canEdit&&canRetouch(target)&&<button disabled={!available||!!checking} onClick={e=>start(target,active,e.currentTarget)}><Icon name="edit"/>{t("精修","Retouch")}</button>}
  <button onClick={()=>{if(canLeave())go(target,active.frame)}}>{t("工作台","Studio")}</button>
 </>}<button onClick={duplicate}>{t("复制","Duplicate")}</button>
 <button onClick={()=>commit(layers.map(n=>picked.includes(n)?{...n,flip:!n.flip}:n))}>{t("镜像","Flip")}</button>
 <button onClick={()=>patch(active,{width:Math.max(16,Math.round(active.width/2))})}>½</button>
 <button onClick={()=>patch(active,{width:Math.min(2048,active.width*2)})}>2×</button>
 {total>1&&<button onClick={()=>patch(active,{frame:(active.frame+1)%total})}>{active.frame+1}/{total} ›</button>}
 <button onClick={remove}>{t("移除","Remove")}</button></>:<><button onClick={()=>show(true)}>＋ {t("添加素材","Add asset")}</button>
 {canEdit&&<button onClick={()=>expand(true)}><Icon name="sparkles"/>{t("生成素材","Generate")}</button>}</>}</div>}
 </>}
 </div>
 {properties&&!focus&&<div className="sc-panel sc-right"><button onClick={()=>inspect(false)}>{t("收起图层","Hide layers")} ×</button>
 <button onClick={()=>align(!snap)} aria-pressed={snap}>{t("8 px 吸附","Snap 8 px")}</button>
 {layers.map((n,i)=><div className="sc-row" key={n.id}>
 <button aria-pressed={picked.includes(n)} onClick={()=>{select([n.id]);center(n)}}>{source(n)?.slot.spec.name??t("版本不可用","Unavailable revision")}</button>
 <button onClick={()=>patch(n,{hidden:!n.hidden})}>{n.hidden?t("显","Show"):t("隐","Hide")}</button>
 <button onClick={()=>patch(n,{locked:!n.locked})}>{n.locked?t("解","Unlock"):t("锁","Lock")}</button>
 <button disabled={n.locked||i===layers.length-1} onClick={()=>{const list=layers.slice();list.splice(i,1);list.splice(i+1,0,n);commit(list)}}>↑</button>
 {!source(n)&&<>
 {items.some(o=>o.status==="passed"&&o.artifact?.assetId===n.asset)&&<button onClick={()=>{
 const found=items.find(o=>o.status==="passed"&&o.artifact?.assetId===n.asset);
 if(found?.artifact){
  const count=found.artifact.modelFiles?8:found.artifact.preview?.kind==="animation"?found.artifact.preview.frames.length:1;
  patch(n,{revision:found.artifact.revisionId,frame:Math.max(0,Math.min(n.frame,count-1))});
 }
 }}>{t("更新版本","Update")}</button>}
 <button onClick={()=>commit(layers.filter(v=>v!==n))}>×</button></>}</div>).reverse()}</div>}
 </div>
 </dialog>
 {editing&&<PixelEditor asset={editing.item.artifact} sessions={sessions} ink="#1946ee"
  title={editing.item.slot.spec.name+(editing.item.artifact.preview?.kind==="animation"?formatMessage(t(" · 第 {0} 帧", " · Frame {0}"), editing.layer.frame + 1):"")}
  frame={editing.item.artifact.preview?.kind==="animation"?editing.layer.frame:undefined}
  unavailable={!source(editing.layer)||!available}
  onAdopted={()=>warn(t("已采用新版，原图层未替换。请在图层中检查，或从素材添加新版。","New version approved. Check Layers or add it from Assets. Existing layers are unchanged."))}
  close={()=>edit(undefined)}/>}
 </>
}

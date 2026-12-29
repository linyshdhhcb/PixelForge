import { useEffect,useRef,useState } from "react";
import type { SlotOutput } from "../../../../../src/contracts/asset-plan";
import { api,post } from "../../../../shared/api-client";
import { media,useProjectWorkspace } from "../../project-shell";
import { box,paint,pixels,png,point,tint,type Box,type Point,type BufferRGBA } from "./pixels";

type Rules={colors:string[]|null;sha256:string;binary:boolean};
type Drag={first:Point;last:Point;before:BufferRGBA;pointer:number};
const hex=(values:BufferRGBA)=>"#"+Array.from(values,n=>n.toString(16).padStart(2,"0")).join("");
export type PixelSession={data:BufferRGBA;past:BufferRGBA[];future:BufferRGBA[];selection?:Box;tool:number;candidate:string};
export function PixelEditor({asset:a,ink,close,sessions}:{sessions:Map<string,PixelSession>;asset:SlotOutput;ink:string;close:()=>void}){
  const {base,projectId,refresh,t}=useProjectWorkspace();
  const dialog=useRef<HTMLDialogElement>(null),canvas=useRef<HTMLCanvasElement>(null);
  const {width:w,height:h}=a;
  const url=base+"/assets/"+a.assetId;
  const key=["pf:pixel",projectId,a.assetId,a.revisionId,a.sha256].join(":");
  const [rules,setRules]=useState<Rules>(),[original,setOriginal]=useState<BufferRGBA>();
  const [data,setData]=useState<BufferRGBA>(),[restore,setRestore]=useState("");
  const [past,setPast]=useState<BufferRGBA[]>([]),[future,setFuture]=useState<BufferRGBA[]>([]);
  const [tool,setTool]=useState(0),[color,setColor]=useState(ink);
  const [selection,select]=useState<Box>(),[mode,setMode]=useState(0),[compare,setCompare]=useState(false);
  const [zoom,setZoom]=useState(1),[message,say]=useState(""),[volatile,warn]=useState(false);
  const [selecting,setSelecting]=useState(false);
  const [leaving,setLeaving]=useState(false);
  const [busy,setBusy]=useState(false),[candidate,setCandidate]=useState("");
  const drag=useRef<Drag|null>(null);
  const rect:Box=selection??[0,0,w,h];
  const limit=Math.min(50,Math.floor(16*1024*1024/(w*h*4)));
  const shown=compare?original:data&&mode?tint(data,w,rect,mode):data;
  useEffect(()=>{
    dialog.current?.showModal();
    const controller=new AbortController();
    const signal=controller.signal;
    async function load(){
      if(w*h>262144||w<1||h<1)throw Error();
      const response=await fetch(media(projectId,a.fileId),{signal});
      if(!response.ok)throw Error();
      const bytes=new Uint8Array(await response.arrayBuffer());
      if(crypto.subtle && hex(new Uint8ClampedArray(await crypto.subtle.digest("SHA-256",bytes))).slice(1)!==a.sha256)throw Error();
      const source=pixels(bytes,w,h);
      if(signal.aborted)return;
      setOriginal(source);setData(source);
      const saved=sessions.get(key);
      if(saved){
        setData(saved.data);setPast(saved.past);setFuture(saved.future);
        select(saved.selection);setTool(saved.tool);setCandidate(saved.candidate);
      }else try{setRestore(localStorage.getItem(key)??"")}catch{warn(true)}
      const allowed=await api<Rules>(url+"/revision-imports?sourceRevisionId="+encodeURIComponent(a.revisionId),{signal});
      if(signal.aborted||allowed.sha256!==a.sha256)return;
      setRules(allowed);
      if(allowed.colors?.length&&!allowed.colors.includes(ink))setColor(allowed.colors[0]);
    }
    load().catch(()=>{if(!signal.aborted)say(t("当前版本不支持写入，或源图无法验证","Read-only revision or invalid source"))});
    return ()=>controller.abort();
  },[key]);
  function draw(buffer:BufferRGBA){
    const ctx=canvas.current?.getContext("2d");
    if(ctx)ctx.putImageData(new ImageData(new Uint8ClampedArray(buffer),w,h),0,0);
  }
  useEffect(()=>{if(shown)draw(shown)},[shown]);
  function store(next:BufferRGBA){
    setData(next);setMode(0);setCompare(false);setRestore("");say("");
    try{
      if(next.every((v,i)=>v===original![i]))localStorage.removeItem(key);
      else localStorage.setItem(key,png(next,w,h));
      warn(false);
    }catch{warn(true)}
  }
  function edit(next:BufferRGBA){
    if(!data||next.every((v,i)=>v===data[i]))return;
    setPast([...past,data].slice(-limit));setFuture([]);store(next);
  }
  function coords(e:React.PointerEvent<HTMLCanvasElement>){
    return point(e.clientX,e.clientY,e.currentTarget.getBoundingClientRect(),w,h);
  }
  function move(e:React.PointerEvent<HTMLCanvasElement>){
    const d=drag.current;
    if(!d||d.pointer!==e.pointerId)return;
    const end=coords(e);
    if(tool===4)select(box(d.first,end));
    else if(tool<2||tool===3){
      const rgba=tool===1?[0,0,0,0]:[...color.slice(1).match(/../g)!.map(c=>parseInt(c,16)),255];
      paint(d.before,w,rect,d.last,end,rgba,tool===3);
      draw(d.before);
    }
    d.last=end;
  }
  const changed=data?.some((v,i)=>v!==original?.[i]);
  const palette=rules?.colors && new Set(rules.colors.map(c=>c.toLowerCase()));
  const illegal=changed && data?.some((alpha,index)=>index%4===3 && !!alpha &&
    ((rules?.binary && alpha!==255) || (!!palette && !palette.has(hex(data.subarray(index-3,index))))));
  const locked=busy||!!candidate||!!restore;
  async function save(){
    if(!data||busy)return;
    setBusy(true);
    try{
      if(candidate){
        await post(url+"/reviews",{revisionId:candidate,decision:"approve",expectedActiveRevisionId:a.revisionId,reason:null});
        try{localStorage.removeItem(key)}catch{}
        sessions.delete(key);refresh();close();
      }else{
        const encoded=png(data,w,h);
        if(encoded.length>950000){say(t("超出 950000 字符上限，请下载副本","Too large. Download a copy"));return}
        const result=await post<{id:string}>(url+"/revision-imports",{sourceRevisionId:a.revisionId,png:encoded});
        setCandidate(result.id);say(t("候选已保存，原版仍生效","Candidate saved. Original remains active"));
      }
    }catch(e){say(t("提交失败，请检查版本和色板","Check revision and palette")+" · "+(e as Error).message)}
    finally{setBusy(false)}
  }
  function exit(discard=false){
    if(busy)return;
    if(discard){
      try{localStorage.removeItem(key)}catch{warn(true)}
      sessions.delete(key);
    }else if(data&&!restore){
      sessions.delete(key);
      if(sessions.size>=3)sessions.delete(sessions.keys().next().value!);
      sessions.set(key,{data,past,future,selection,tool,candidate});
    }
    close();
  }
  function requestExit(){
    if(changed&&!candidate)setLeaving(true);
    else exit();
  }
  return <dialog ref={dialog} className="v2-editor" onCancel={e=>{e.preventDefault();if(!busy)requestExit()}}>
    <header><strong>{t("像素编辑","Pixel editor")} · {w} × {h}</strong>
      <button disabled={busy} onClick={requestExit}>{t("关闭","Close")}</button></header>
    {leaving&&<div className="v2-actions" role="alert">
      <strong>{t("尚未保存候选","Unsaved candidate")}</strong>
      <button onClick={()=>setLeaving(false)}>{t("继续编辑","Keep editing")}</button>
      <button disabled={volatile} onClick={()=>exit()}>{t("保留本机草稿","Keep local draft")}</button>
      <button onClick={()=>exit(true)}>{t("放弃更改","Discard changes")}</button>
    </div>}
    {restore&&<div>{t("发现本机草稿","Local draft found")}
      <button onClick={()=>{try{const next=pixels(Uint8Array.from(atob(restore),c=>c.charCodeAt(0)),w,h);setRestore("");edit(next)}catch{say(t("草稿损坏","Corrupt draft"))}}}>{t("恢复","Restore")}</button>
      <button onClick={()=>store(original!)}>{t("放弃","Discard")}</button></div>}
    {data&&<>
      <div className="v2-actions">
        {[t("铅笔","Pencil"),t("橡皮","Erase"),t("取色","Pick"),t("填充","Fill"),t("框选","Select")].map((label,i)=>
          <button key={i} disabled={locked} aria-pressed={tool===i} onClick={()=>{setTool(i);setMode(0);setCompare(false)}}>{label}</button>)}
        <input aria-label={t("颜色","Color")} type="color" value={color} disabled={locked||!!rules?.colors} onChange={e=>setColor(e.target.value)}/>
        {rules?.colors?.map(c=><button key={c} title={c} aria-label={c} style={{background:c}} onClick={()=>setColor(c)}/>)}
        {selection&&<button disabled title={t("仅支持手动修改选区","Manual selection edits only")}>{t("选区 AI 未开放","Region AI unavailable")}</button>}
        <button disabled={locked||!selection} onClick={()=>select(undefined)}>{t("取消选区","Deselect")}</button>
        <button disabled={locked||!past.length} onClick={()=>{setFuture([...future,data]);store(past.at(-1)!);setPast(past.slice(0,-1))}}>{t("撤销","Undo")}</button>
        <button disabled={locked||!future.length} onClick={()=>{setPast([...past,data]);store(future.at(-1)!);setFuture(future.slice(0,-1))}}>{t("重做","Redo")}</button>
        <button onClick={()=>setZoom(zoom===4?1:zoom*2)}>{zoom}×</button>
      </div>
      <div className="v2-edit-stage">
      <div className="v2-paper"><div style={{width:"min("+zoom*76+"vw,"+zoom*42*w/h+"dvh)"}}>
        <canvas width={w} height={h} ref={canvas} onPointerDown={e=>{
          if(locked||compare||mode||drag.current||e.button!==0)return;
          const start=coords(e);
          if(tool===2){const i=4*(start[1]*w+start[0]);setColor(hex(data.slice(i,i+3)));return}
          e.currentTarget.setPointerCapture(e.pointerId);
          if(tool===4)setSelecting(true);
          drag.current={first:start,last:start,before:data.slice(),pointer:e.pointerId};
          move(e);
          if(tool===3){edit(drag.current.before);drag.current=null}
        }} onPointerMove={move} onPointerUp={e=>{
          if(drag.current?.pointer===e.pointerId){move(e);edit(drag.current.before);drag.current=null}
        }} onLostPointerCapture={e=>{if(!drag.current||e.pointerId===drag.current.pointer){drag.current=null;setSelecting(false);draw(shown!)}}}/>
        {selection&&<span style={{left:rect[0]*100/w+"%",top:rect[1]*100/h+"%",width:(rect[2]-rect[0])*100/w+"%",height:(rect[3]-rect[1])*100/h+"%"}}/>}
      </div></div>
      {selection&&!selecting&&!locked&&<div className="v2-picks">
        <strong>{t("选区配色","Selection")} · {rect[2]-rect[0]} × {rect[3]-rect[1]}</strong>
        {[t("暖调","Warm"),t("冷调","Cool"),t("异色","Shift")].map((label,i)=>
          <button key={i} aria-pressed={mode===i+1&&!compare} onClick={()=>{setMode(i+1);setCompare(false)}}>
            <img alt="" src={"data:image/png;base64,"+png(tint(data,w,rect,i+1),w,h)}/>{label}
          </button>)}
      </div>}
      </div>
      <div className="v2-actions">
        {[t("当前","Current"),t("暖调","Warm"),t("冷调","Cool"),t("异色","Shift")].slice(0,selection?1:4).map((label,i)=>
          <button key={i} disabled={locked} aria-pressed={!compare&&mode===i} onClick={()=>{setMode(i);setCompare(false)}}>{label}</button>)}
        {mode>0&&!compare&&<button onClick={()=>edit(shown!)}>{t("应用配色","Apply colors")}</button>}
        <button aria-pressed={compare} onClick={()=>setCompare(!compare)}>{t("查看原版","Original")}</button>
        <a download={a.revisionId+".png"} href={"data:image/png;base64,"+png(shown!,w,h)}>{t("下载副本","Download copy")}</a>
        <button className="aw-send" disabled={busy||!!restore||compare||!!mode||!rules||!!illegal||!changed} onClick={save}>
          {candidate?t("采用候选","Adopt candidate"):t("保存候选","Save candidate")}</button>
      </div>
    </>}
    <output>{illegal?t("超出项目色板或透明度范围","Outside project palette or alpha rules"):message} {volatile?t("仅当前页面","Session only"):changed?t("本机草稿","Local draft"):""}</output>
  </dialog>;
}

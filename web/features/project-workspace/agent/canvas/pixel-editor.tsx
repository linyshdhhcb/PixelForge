import "./retouch.css";
import {WorkspaceIcon as Icon} from "../../../../shared/ui/workspace-icon";
const toolIcons=["edit","eraser","picker","bucket","marquee","line-tool","lasso"];
import {regionalPalette} from "./region";
import { useMemo,useEffect,useLayoutEffect,useRef,useState } from "react";
import type { SlotOutput } from "../../../../../src/contracts/asset-plan";
import { api,post } from "../../../../shared/api-client";
import { media,useProjectWorkspace } from "../../project-shell";
import { lasso,box,paint,pixels,png,point,tint,type Box,type Point,type BufferRGBA } from "./pixels";

type Rules={colors:string[]|null;sha256:string;binary:boolean};
type Drag={first:Point;last:Point;before:BufferRGBA;pointer:number};
const hex=(values:BufferRGBA)=>"#"+Array.from(values,n=>n.toString(16).padStart(2,"0")).join("");
export type PixelSession={data:BufferRGBA;past:BufferRGBA[];future:BufferRGBA[];selection?:Box;loop?:Point[];tool:number;candidate:string};
export function PixelEditor({asset:a,ink,close,sessions,title,frame,onAdopted,unavailable}:{frame?:number;sessions:Map<string,PixelSession>;title?:string;asset:SlotOutput;ink:string;close:()=>void;onAdopted?:(id:string)=>void;unavailable?:boolean}){
  const {base,projectId,refresh,t,dark,localTools,offline,summary}=useProjectWorkspace();
  const dialog=useRef<HTMLDialogElement>(null),canvas=useRef<HTMLCanvasElement>(null);
  const crop=frame!==undefined&&a.preview?.kind==="animation"?a.preview.frames[frame]?.rect:undefined;
  const w=crop?.[2]??a.width,h=crop?.[3]??a.height;
  const atlas=useRef<BufferRGBA|null>(null);
  function extract(raw:BufferRGBA){
    if(!crop)return raw;
    if(crop[0]<0||crop[1]<0||crop[0]+w>a.width||crop[1]+h>a.height)throw Error("frame");
    const dest=new Uint8ClampedArray(w*h*4);
    for(let i=0;i<h;i++){
      const start=((crop[1]+i)*a.width+crop[0])*4;
      dest.set(raw.subarray(start,start+w*4),i*w*4);
    }
    return dest;
  }
  const url=base+"/assets/"+a.assetId;
  const key=["pf:pixel",projectId,a.assetId,a.revisionId,a.sha256].join(":")+(crop?":frame:"+frame:"");
  const [rules,setRules]=useState<Rules>(),[original,setOriginal]=useState<BufferRGBA>();
  const [data,setData]=useState<BufferRGBA>(),[restore,setRestore]=useState("");
  const [past,setPast]=useState<BufferRGBA[]>([]),[future,setFuture]=useState<BufferRGBA[]>([]);
  const [tool,setTool]=useState(0),[color,setColor]=useState(ink);
  const [grid,setGrid]=useState(false),[mirror,setMirror]=useState(false);
  const [loop,setLoop]=useState<Point[]>([]);
  const outline=useRef<Point[]>([]);
  const [selection,select]=useState<Box>(),[mode,setMode]=useState(0),[compare,setCompare]=useState(false);
  const [zoom,setZoom]=useState(1),[message,say]=useState(""),[volatile,warn]=useState(false);
  const [selecting,setSelecting]=useState(false);
  const [leaving,setLeaving]=useState(false);
  const [busy,setBusy]=useState(false),[candidate,setCandidate]=useState("");
  const drag=useRef<Drag|null>(null);
  const [instruction,type]=useState("");
  const request=useRef<AbortController|null>(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  const rect:Box=selection??[0,0,w,h];
  const limit=Math.min(50,Math.floor(16*1024*1024/(w*h*4)));
  const mask=useMemo(()=>loop.length&&!selecting?lasso(loop,w,h):undefined,[loop,selecting,w,h]);
  const shown=compare?original:data&&mode?tint(data,w,rect,mode,mask):data;
  useLayoutEffect(()=>{
    const node=dialog.current!;
    node.showModal();
    return ()=>node.close();
  },[]);
  useEffect(()=>{
    const controller=new AbortController();
    const signal=controller.signal;
    async function load(){
      if(w*h>262144||a.width*a.height>4194304||w<1||h<1||frame!==undefined&&!crop)throw Error();
      const response=await fetch(media(projectId,a.fileId),{signal});
      if(!response.ok)throw Error();
      const bytes=new Uint8Array(await response.arrayBuffer());
      if(!crypto.subtle || hex(new Uint8ClampedArray(await crypto.subtle.digest("SHA-256",bytes))).slice(1)!==a.sha256)throw Error();
      atlas.current=pixels(bytes,a.width,a.height);
      const source=extract(atlas.current);
      if(signal.aborted)return;
      setOriginal(source);setData(source);
      const saved=sessions.get(key);
      if(saved){
        setData(saved.data);setPast(saved.past);setFuture(saved.future);
        setLoop(saved.loop??[]);select(saved.selection);setTool(saved.tool);setCandidate(saved.candidate);
      }else try{setRestore(localStorage.getItem(key)??"")}catch{warn(true)}
      if(crop)return;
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
    setData(next);setMode(0);setCompare(false);setRestore("");if(rules)say("");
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
    if(tool===6){
      if((end[0]!==d.last[0]||end[1]!==d.last[1])&&outline.current.length<2048){
        outline.current.push(end);setLoop([...outline.current]);
      }
    }else if(tool===4)select(box(d.first,end));
    else if(tool<2||tool===3||tool===5){
      const rgba=tool===1?[0,0,0,0]:[...color.slice(1).match(/../g)!.map(c=>parseInt(c,16)),255];
      if(tool===5)d.before=data!.slice();
      const start=tool===5?d.first:d.last;
      paint(d.before,w,rect,start,end,rgba,tool===3,mask);
      if(mirror&&tool!==3)paint(d.before,w,rect,[w-1-start[0],start[1]],[w-1-end[0],end[1]],rgba,false,mask);
      draw(d.before);
    }
    d.last=end;
  }
  const changed=data?.some((v,i)=>v!==original?.[i]);
  const palette=rules?.colors && new Set(rules.colors.map(c=>c.toLowerCase()));
  const illegal=changed && data?.some((alpha,index)=>index%4===3 && !!alpha &&
    ((rules?.binary && alpha!==255) || (!!palette && !palette.has(hex(data.subarray(index-3,index))))));
  const locked=busy||!!candidate||!!restore||leaving;
  const swatches=useMemo(()=>{
    if(rules?.colors)return rules.colors;
    const counts=new Map<string,number>();
    if(original)for(let i=0;i<original.length;i+=4){
      if(!original[i+3])continue;
      const k=hex(original.subarray(i,i+3));
      counts.set(k,(counts.get(k)??0)+1);
    }
    return [...counts.keys()].sort((a,b)=>counts.get(b)!-counts.get(a)!).slice(0,24);
  },[rules,original]);
  const writable=!unavailable&&(!!rules||!!crop&&!!original)&&localTools&&!offline&&!summary?.running;
  const undo=()=>{if(data&&!locked&&past.length){setFuture([...future,data]);store(past.at(-1)!);setPast(past.slice(0,-1))}};
  const redo=()=>{if(data&&!locked&&future.length){setPast([...past,data]);store(future.at(-1)!);setFuture(future.slice(0,-1))}};
  async function recolor(){
    if(request.current||loop.length||!selection||!original||!writable||changed||locked||mode||compare||instruction.trim().length<3)return;
    const controller=new AbortController();
    request.current=controller;setBusy(true);say(t("Agent 正在调整选区配色","Agent is recoloring the selection"));
    try{
      const result=await regionalPalette(url,projectId,a,atlas.current!,selection,instruction.trim(),controller.signal,frame);
      if(controller.signal.aborted)return;
      setData(extract(result.data));setCandidate(result.id);
      say(t("候选已验证，原版仍生效","Candidate verified. Original remains active"));
    }catch{
      if(!controller.signal.aborted)say(t("未能验证候选，请查看项目任务记录","Could not verify candidate. Check the job history"));
    }finally{request.current=null;setBusy(false)}
  }
  async function save(){
    if(!data||busy||!!crop&&!candidate||!writable||restore||leaving||compare||mode||illegal||!changed)return;
    setBusy(true);
    try{
      if(candidate){
        await post(url+"/reviews",{revisionId:candidate,decision:"approve",expectedActiveRevisionId:a.revisionId,reason:null});
        try{localStorage.removeItem(key)}catch{}
        sessions.delete(key);onAdopted?.(candidate);refresh();close();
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
      sessions.set(key,{data,past,future,selection,tool,candidate,loop});
    }
    close();
  }
  function requestExit(){
    if(changed&&!candidate)setLeaving(true);
    else exit();
  }
  return <dialog ref={dialog} aria-label={t("像素精修","Pixel retouch")} className="v2-editor pf-retouch" data-dark={dark} onKeyDown={e=>{
    if(e.target instanceof HTMLInputElement||locked)return;
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="z"){e.preventDefault();e.shiftKey?redo():undo();return}
    const index="beigmlq".indexOf(e.key.toLowerCase());
    if(index>=0&&!e.metaKey&&!e.ctrlKey&&!e.altKey){setTool(index);setMode(0);setCompare(false)}
  }} onCancel={e=>{e.preventDefault();if(request.current){request.current.abort();close()}else if(!busy)requestExit()}}>
    <header><img src="/home/mark.svg" alt="" width="26"/><strong>{title||t("像素精修","Pixel retouch")}</strong>
      <small>{w} × {h} px</small>
      <button disabled={locked||!past.length} onClick={undo}><Icon name="undo"/>{t("撤销","Undo")}</button>
      <button disabled={locked||!future.length} onClick={redo}><Icon name="redo"/>{t("重做","Redo")}</button>
      <button disabled={busy&&!request.current} onClick={()=>{if(request.current){request.current.abort();close()}else requestExit()}}><Icon name="close"/>{t("关闭","Close")}</button>
      <button className="rt-save" disabled={busy||!!crop&&!candidate||!!restore||leaving||compare||!!mode||!writable||!!illegal||!changed} onClick={save}>
        <Icon name={candidate?"check":"clipboard"}/>{candidate?t("采用候选","Adopt candidate"):crop?t("单帧草稿","Frame draft"):t("保存候选","Save candidate")}</button>
    </header>
    {leaving&&<div className="rt-warning" role="alert">
      <strong>{t("尚未保存候选","Unsaved candidate")}</strong>
      <button onClick={()=>setLeaving(false)}>{t("继续编辑","Keep editing")}</button>
      <button disabled={volatile} onClick={()=>exit()}>{t("保留本机草稿","Keep local draft")}</button>
      <button onClick={()=>exit(true)}>{t("放弃更改","Discard changes")}</button>
    </div>}
    {restore&&<div className="rt-warning">{t("发现本机草稿","Local draft found")}
      <button onClick={()=>{try{const next=pixels(Uint8Array.from(atob(restore),c=>c.charCodeAt(0)),w,h);setRestore("");edit(next)}catch{say(t("草稿损坏","Corrupt draft"))}}}>{t("恢复","Restore")}</button>
      <button onClick={()=>store(original!)}>{t("放弃","Discard")}</button></div>}
    {data&&<>
      <div className="rt-rail">
        {[t("铅笔","Pencil"),t("橡皮","Erase"),t("取色","Pick"),t("填充","Fill"),t("框选","Select"),t("直线","Line"),t("套索","Lasso")].map((label,i)=>
          <button key={i} disabled={locked} title={label+" · "+"BEIGMLQ"[i]} aria-label={label} aria-pressed={tool===i} onClick={()=>{setTool(i);setMode(0);setCompare(false)}}><Icon name={toolIcons[i]!}/><span>{label}</span><kbd>{"BEIGMLQ"[i]}</kbd></button>)}
      </div>
      <div className="rt-colors">
        <b>{t("画笔颜色","Ink")}</b>
        <label style={{backgroundColor:color}}><input aria-label={t("颜色","Color")} type="color" value={color} disabled={locked||!!rules?.colors} onChange={e=>setColor(e.target.value)}/></label>
        <code>{color.toUpperCase()}</code>
        <b>{t("素材色板","Palette")}</b>
        <div>{swatches.map(c=><button key={c} disabled={locked} title={c} aria-label={c} aria-pressed={c.toLowerCase()===color.toLowerCase()} style={{background:c}} onClick={()=>{setColor(c);if(tool===1||tool===2)setTool(0)}}/>)}</div>
        <button disabled={locked} aria-pressed={mirror} onClick={()=>setMirror(!mirror)}><Icon name="reflect"/>{t("镜像绘制","Mirror")}</button>
        {selection&&!selecting&&<button disabled={locked} onClick={()=>{select(undefined);setLoop([]);setMode(0)}}>{t("取消选区","Deselect")}</button>}
        <figure><img alt={t("原尺寸","Actual size")} src={"data:image/png;base64,"+png(shown!,w,h)}/><figcaption>{t("原尺寸","Actual size")}</figcaption></figure>
      </div>
      <div className="rt-stage">
      <div className="rt-scale">
       <button aria-pressed={grid} onClick={()=>setGrid(!grid)}><Icon name="grid"/>{t("网格","Grid")}</button>
       <button onClick={()=>setZoom(Math.max(.5,zoom/2))}>−</button>
       <button onClick={()=>setZoom(1)}>{zoom*100}%</button>
       <button onClick={()=>setZoom(Math.min(8,zoom*2))}>＋</button>
      </div>
      <div className="rt-paper"><div data-grid={grid} style={{width:"min("+zoom*94+"cqw,"+zoom*94*w/h+"cqh)",backgroundSize:(100/w)+"% "+(100/h)+"%"}}>
        <canvas width={w} height={h} ref={canvas} onPointerDown={e=>{
          if(locked||compare||mode||drag.current||e.button!==0)return;
          const start=coords(e);
          if(tool===2){const i=4*(start[1]*w+start[0]);setColor(hex(data.slice(i,i+3)));setTool(0);return}
          e.currentTarget.setPointerCapture(e.pointerId);
          if(tool===4||tool===6){setSelecting(true);outline.current=[start];setLoop(tool===6?[start]:[]);select(undefined)}
          drag.current={first:start,last:start,before:data.slice(),pointer:e.pointerId};
          move(e);
          if(tool===3){edit(drag.current.before);drag.current=null}
        }} onPointerMove={move} onPointerUp={e=>{
          if(drag.current?.pointer===e.pointerId){move(e);
            if(tool===6){
              const path=outline.current;
              if(path.length>=3&&lasso(path,w,h).some(Boolean)){
                const xs=path.map(p=>p[0]),ys=path.map(p=>p[1]);
                select([Math.min(...xs),Math.min(...ys),Math.max(...xs)+1,Math.max(...ys)+1]);
              }else setLoop([]);
            }
            edit(drag.current.before);drag.current=null}
        }} onLostPointerCapture={e=>{if(!drag.current||e.pointerId===drag.current.pointer){drag.current=null;setSelecting(false);draw(shown!)}}}/>
        {loop.length>0&&<svg className="rt-loop" viewBox={"0 0 "+w+" "+h} aria-hidden="true"><polygon points={loop.map(([x,y])=>(x+.5)+","+(y+.5)).join(" ")}/></svg>}
        {selection&&!loop.length&&<span style={{left:rect[0]*100/w+"%",top:rect[1]*100/h+"%",width:(rect[2]-rect[0])*100/w+"%",height:(rect[3]-rect[1])*100/h+"%"}}/>}
      </div></div>
      {selection&&!selecting&&!locked&&<div className="v2-picks">
        <strong>{t("选区配色","Selection")} · {rect[2]-rect[0]} × {rect[3]-rect[1]}</strong>
        {[t("暖调","Warm"),t("冷调","Cool"),t("异色","Shift")].map((label,i)=>
          <button key={i} aria-pressed={mode===i+1&&!compare} onClick={()=>{setMode(i+1);setCompare(false)}}>
            <img alt="" src={"data:image/png;base64,"+png(tint(data,w,rect,i+1,mask),w,h)}/>{label}
          </button>)}
      </div>}
      </div>
      <div className="rt-foot">
        {selection&&!loop.length&&!selecting&&writable&&!candidate&&!changed&&!mode&&!compare&&<div className="rt-agent">
          <input aria-label={t("选区改色指令","Selection prompt")} placeholder={t("如：把火焰改成金色","Recolor the flames gold")} disabled={busy} maxLength={1000} value={instruction} onChange={e=>type(e.target.value)}/>
          <button disabled={busy||instruction.trim().length<3} onClick={recolor}><Icon name="sparkles"/>{t("AI 选区改色","AI recolor")}</button>
        </div>}
        {[t("当前","Current"),t("暖调","Warm"),t("冷调","Cool"),t("异色","Shift")].slice(0,selection?1:4).map((label,i)=>
          <button key={i} disabled={locked} aria-pressed={!compare&&mode===i} onClick={()=>{setMode(i);setCompare(false)}}>{label}</button>)}
        {mode>0&&!compare&&<button onClick={()=>edit(shown!)}>{t("应用配色","Apply colors")}</button>}
        <button aria-pressed={compare} disabled={busy} onClick={()=>setCompare(!compare)}>{t("查看原版","Original")}</button>
        {!candidate&&!busy&&<a download={a.revisionId+(frame===undefined?"":"-"+(frame+1))+".png"} href={"data:image/png;base64,"+png(shown!,w,h)}><Icon name="download"/>{t("下载副本","Download copy")}</a>}
      </div>
    </>}
    <output>{unavailable?t("版本已变化，请关闭后重新选择。","Revision changed. Close and select it again."):crop&&!candidate?t("手绘仅存本机，可下载单帧。框选原图可用 AI 改色。","Local frame draft. Select original pixels for AI recoloring.")+" ":""}{illegal?t("超出项目色板或透明度范围","Outside project palette or alpha rules"):message} {volatile?t("仅当前页面","Session only"):changed?t("本机草稿","Local draft"):""}</output>
  </dialog>;
}

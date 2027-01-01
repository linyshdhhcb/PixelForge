"use client";
import {useWorkspace} from "../../../../shared/layout/app-shell";
import {translator} from "../../../../shared/i18n/locale";
import "./retouch.css";
import {LayerPanel,Timeline} from "./pixel-panels";
import {preview,composite,count,fits,replaceCell,restoreBook,serialize,single,type Book} from "./pixel-book";
import {WorkspaceIcon as Icon} from "../../../../shared/ui/workspace-icon";
const toolIcons=["edit","eraser","picker","bucket","marquee","line-tool","lasso"];
import {regionalPalette} from "./region";
import { useMemo,useEffect,useLayoutEffect,useRef,useState } from "react";
import type { SlotOutput } from "../../../../../src/contracts/asset-plan";
import {validEffectTrack,type PixelProjectRead} from "../../../../../src/contracts/pixel-project";
import { api,post,ApiError } from "../../../../shared/api-client";
import { media,useProjectWorkspace } from "../../project-shell";
import { downloadPng,lasso,box,paint,pixels,png,point,tint,type Box,type Point,type BufferRGBA } from "./pixels";

type Rules={colors:string[]|null;sha256:string;binary:boolean};
type Drag={first:Point;last:Point;before:BufferRGBA;pointer:number;ink:string};
const hex=(values:BufferRGBA)=>"#"+Array.from(values,n=>n.toString(16).padStart(2,"0")).join("");
export type PixelSession={version?:number;book:Book;past:Book[];future:Book[];selection?:Box;loop?:Point[];tool:number;candidate:string};
type EditorProps={asset:SlotOutput;frame?:number;sessions:Map<string,PixelSession>;title?:string;ink:string;close:()=>void;onAdopted?:(id:string)=>void;unavailable?:boolean};
export function PixelEditor(props:EditorProps){
  const workspace=useProjectWorkspace();
  return <EditorSurface {...props} workspace={workspace}/>;
}

export function FreeEditor({close,title}:{close:()=>void;title:string}){
  const [size,resize]=useState(32);
  const sessions=useRef(new Map<string,PixelSession>());
  return <EditorSurface key={size} title={title} size={size} resize={resize} sessions={sessions.current}
    close={close} ink="#1946ee"/>;
}

type SurfaceProps=Omit<EditorProps,"asset">&{asset?:SlotOutput;workspace?:ReturnType<typeof useProjectWorkspace>;size?:number;resize?:(size:number)=>void};
function EditorSurface({asset:a,ink,close,sessions,title,frame,onAdopted,unavailable,workspace,size=32,resize}:SurfaceProps){
  const {locale,dark}=useWorkspace();
  const t=translator(locale);
  const {base="",projectId="",localTools=false,offline=true,summary}=workspace??{};
  const dialog=useRef<HTMLDialogElement>(null),canvas=useRef<HTMLCanvasElement>(null);
  const crop=frame!==undefined&&a?.preview?.kind==="animation"?a.preview.frames[frame]?.rect:undefined;
  const sourceWidth=a?.width??size,sourceHeight=a?.height??size;
  const w=crop?.[2]??sourceWidth,h=crop?.[3]??sourceHeight;
  const atlas=useRef<BufferRGBA|null>(null);
  function extract(raw:BufferRGBA,area=crop){
    if(!area)return raw;
    if(area[0]<0||area[1]<0||area[0]+w>sourceWidth||area[1]+h>sourceHeight)throw Error("frame");
    const dest=new Uint8ClampedArray(w*h*4);
    for(let i=0;i<h;i++){
      const start=((area[1]+i)*sourceWidth+area[0])*4;
      dest.set(raw.subarray(start,start+w*4),i*w*4);
    }
    return dest;
  }
  const url=a?base+"/assets/"+a.assetId:"";
  const key=a?["pf:pixel",projectId,a.assetId,a.revisionId,a.sha256].join(":")+(crop?":frame:"+frame:""):"pf:free:1:"+size;
  const projectUrl=url+"/pixel-project";
  const localCopy=useRef<string|null>(null);
  const [version,setVersion]=useState<number>();
  const [baseline,setBaseline]=useState<Book>();
  const [conflict,setConflict]=useState(false);
  const [restoreStale,setRestoreStale]=useState(false);
  const [rules,setRules]=useState<Rules>(),[original,setOriginal]=useState<BufferRGBA>();
  const [book,setBook]=useState<Book>(),[restore,setRestore]=useState("");
  const [past,setPast]=useState<Book[]>([]),[future,setFuture]=useState<Book[]>([]);
  const [tool,setTool]=useState(0),[color,setColor]=useState(ink);
  const [secondary,setSecondary]=useState("#ffffff"),[scale,setScale]=useState(1);
  const cursor=useRef<HTMLElement>(null),position=useRef<HTMLElement>(null);
  function swap(){setSecondary(color);setColor(secondary)}
  function locate([x,y]:Point){
    if(!cursor.current||!position.current)return;
    cursor.current.hidden=false;
    cursor.current.style.left=x*100/w+"%";
    cursor.current.style.top=y*100/h+"%";
    position.current.textContent="X "+x+"  Y "+y;
  }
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
  const [onion,toggle]=useState(false);
  const [scope,setScope]=useState<string>();
  const [head,play]=useState<number|null>(null),[layersOpen,showLayers]=useState(false);
  const data=book?.layers[book.layer].cells[book.frame];
  const frames=useMemo(()=>book?Array.from({length:count(book)},(_,i)=>composite(book,i)):[],[book?.layers]);
  const merged=book?frames[book.frame]:undefined;
  const multi=frames.length>1||!!book?.effect;
  const track=book?.effect;
  const stage=scope&&track?.frames[book!.frame]?.stage===scope?scope:undefined;
  const first=stage?track!.frames.findIndex(f=>f.stage===stage):0;
  const last=stage?track!.frames.findLastIndex(f=>f.stage===stage):frames.length-1;
  function startPlayback(i:number|null){
    setMode(0);setCompare(false);
    play(i===null?null:track?first:i);
  }
  const hidden=book&&(!book.layers[book.layer].visible||!book.layers[book.layer].opacity);
  useEffect(()=>{
    if(head===null||!book)return;
    const next=head<last?head+1:stage||track?.playback==="once"?null:first;
    const timer=setTimeout(()=>play(next),book.durations?.[head]??1000/book.fps);
    return ()=>clearTimeout(timer);
  },[head,book,first,last,stage,track]);
  const rect:Box=selection??[0,0,w,h];
  const limit=Math.min(50,Math.floor(16*1024*1024/(w*h*4*Math.max(1,frames.length))));
  const mask=useMemo(()=>loop.length&&!selecting?lasso(loop,w,h):undefined,[loop,selecting,w,h]);
  const tinted=data&&mode?tint(data,w,rect,mode,mask):undefined;
  const shown=head!==null?frames[head]:compare?original:tinted&&book?composite(book,book.frame,tinted):merged;
  useLayoutEffect(()=>{
    const node=dialog.current!;
    node.showModal();
    return ()=>node.close();
  },[]);
  useEffect(()=>{
    const controller=new AbortController();
    const signal=controller.signal;
    async function load(){
      if(!a){
        const blank=new Uint8ClampedArray(w*h*4);
        setOriginal(blank);
        const saved=sessions.get(key);
        setBook(saved?.book??single(blank));
        try{
          localCopy.current=localStorage.getItem(key);
          if(!saved&&localCopy.current)setRestore(localCopy.current);
        }catch{warn(true)}
        if(saved){setPast(saved.past);setFuture(saved.future);setTool(saved.tool)}
        return;
      }
      if(w*h>262144||a.width*a.height>4194304||w<1||h<1||frame!==undefined&&!crop)throw Error();
      const response=await fetch(media(projectId,a.fileId),{signal});
      if(!response.ok)throw Error();
      const bytes=new Uint8Array(await response.arrayBuffer());
      if(!crypto.subtle || hex(new Uint8ClampedArray(await crypto.subtle.digest("SHA-256",bytes))).slice(1)!==a.sha256)throw Error();
      atlas.current=pixels(bytes,a.width,a.height);
      const source=extract(atlas.current);
      if(signal.aborted)return;
      let remote:Book|undefined,revision:number|undefined;
      if(localTools&&!offline&&!unavailable){
        const query=new URLSearchParams({sourceRevisionId:a.revisionId,sha256:a.sha256});
        if(crop)query.set("frame",String(frame));
        try{
          const result=await api<PixelProjectRead>(projectUrl+"?"+query,{signal});
          if(!Number.isSafeInteger(result.version)||result.version<0)throw Error("version");
          if(result.document!==null)remote=restoreBook(result.document,w,h);
          if(result.effect){
            if(!sourceFrames||!validEffectTrack(result.effect,sourceFrames.length)||
              !fits(1,sourceFrames.length,w*h*4,true)||
              !sourceFrames.every(f=>f.rect[2]===w&&f.rect[3]===h))throw Error("effect");
            if(!remote){
              const cells=sourceFrames.map(f=>extract(atlas.current!,f.rect));
              const durations=sourceFrames.map(f=>f.durationMs??125);
              remote={...single(source),frame:frame??0,durations,effect:result.effect,
                layers:[{name:"",visible:true,opacity:100,cells}]};
            }else if(!remote.effect&&count(remote)===sourceFrames.length){
              remote={...remote,effect:result.effect};
            }
          }
          revision=result.version;
        }catch{
          if(signal.aborted)return;
          say(t("未能读取服务端工程，当前仅支持本机编辑","Project unavailable. Editing locally."));
        }
      }
      if(signal.aborted)return;
      setVersion(revision);setBaseline(remote);setOriginal(source);setBook(remote??single(source));
      const saved=sessions.get(key);
      try{localCopy.current=localStorage.getItem(key)}catch{warn(true)}
      if(saved&&saved.version===revision){
        setBook(saved.book);setPast(saved.past);setFuture(saved.future);
        setLoop(saved.loop??[]);select(saved.selection);setTool(saved.tool);setCandidate(saved.candidate);
      }else{
        const raw=localCopy.current??"";
        const prefix=/^@(\d+)\n/.exec(raw);
        const draft=prefix?raw.slice(prefix[0].length):raw;
        if(draft&&(!remote||draft!==serialize(remote,w,h))){
          setRestoreStale(!!remote&&(!prefix||Number(prefix[1])!==revision));
          setRestore(draft);
        }
      }
      if(crop)return;
      const allowed=await api<Rules>(url+"/revision-imports?sourceRevisionId="+encodeURIComponent(a.revisionId),{signal}).catch(()=>undefined);
      if(signal.aborted)return;
      if(!allowed||allowed.sha256!==a.sha256){
        if(revision===undefined)say(t("当前版本不支持写入，仅可在本机编辑。","Read-only revision. Editing locally."));
        return;
      }
      setRules(allowed);
      if(allowed.colors?.length){
        const primary=allowed.colors.includes(ink)?ink:allowed.colors[0];
        setColor(primary);
        setSecondary(allowed.colors.find(c=>c!==primary)??primary);
      }
    }
    load().catch(()=>{if(!signal.aborted)say(t("当前版本不支持写入，或源图无法验证","Read-only revision or invalid source"))});
    return ()=>controller.abort();
  },[key]);
  function draw(buffer:BufferRGBA){
    const ctx=canvas.current?.getContext("2d");
    if(ctx)ctx.putImageData(new ImageData(new Uint8ClampedArray(buffer),w,h),0,0);
  }
  useEffect(()=>{if(shown)draw(shown)},[shown]);
  function dirty(next:Book){
    const l=next.layers[0];
    return !!next.effect||next.layers.length>1||count(next)>1||!l.visible||l.opacity!==100||!!l.name||
      l.cells[0].some((v,i)=>v!==original?.[i]);
  }
  function unsaved(next:Book){
    return baseline?next.effect!==baseline.effect||next.layers!==baseline.layers||next.fps!==baseline.fps||next.durations!==baseline.durations:dirty(next);
  }
  function store(next:Book){
    setBook(next);setMode(0);setCompare(false);setRestore("");play(null);if(version!==undefined||rules)say("");
    try{
      if(!unsaved(next)){
        if(localStorage.getItem(key)===localCopy.current)localStorage.removeItem(key);
        localCopy.current=null;
      }else{
        const value=(version===undefined?"":"@"+version+"\n")+serialize(next,w,h);
        localStorage.setItem(key,value);
        localCopy.current=value;
      }
      warn(false);
    }catch{warn(true)}
  }
  function commit(next:Book){
    if(!book||next===book||drag.current||busy||candidate||leaving||head!==null)return;
    setPast([...past,book].slice(-limit));setFuture([]);store(next);
  }
  function choose(next:Book){
    if(drag.current||(locked&&!(candidate&&!busy&&head===null&&next.layers===book?.layers)))return;
    setBook(next);setMode(0);setCompare(false);
  }
  function edit(next:BufferRGBA){
    if(!book||!data||hidden||next.every((v,i)=>v===data[i]))return;
    commit(replaceCell(book,next));
  }
  const sourceFrames=crop&&a?.preview?.kind==="animation"?a.preview.frames:undefined;
  function importFrames(){
    if(!sourceFrames||!atlas.current||!book||dirty(book))return;
    const cells=sourceFrames.map(f=>extract(atlas.current!,f.rect));
    const ms=sourceFrames.reduce((sum,f)=>sum+(f.durationMs??125),0)/cells.length;
    const durations=sourceFrames.map(f=>Math.max(1,Math.min(60000,Math.round(f.durationMs??125))));
    commit({...book,durations,frame:frame??0,fps:Math.max(1,Math.min(30,Math.round(1000/ms))),
      layers:[{...book.layers[0],cells}]});
  }
  function coords(e:React.PointerEvent<HTMLCanvasElement>){
    return point(e.clientX,e.clientY,e.currentTarget.getBoundingClientRect(),w,h);
  }
  function move(e:React.PointerEvent<HTMLCanvasElement>){
    const d=drag.current;
    const end=coords(e);
    locate(end);
    if(!d||d.pointer!==e.pointerId)return;
    if(tool===6){
      if((end[0]!==d.last[0]||end[1]!==d.last[1])&&outline.current.length<2048){
        outline.current.push(end);setLoop([...outline.current]);
      }
    }else if(tool===4)select(box(d.first,end));
    else if(tool<2||tool===3||tool===5){
      const rgba=tool===1?[0,0,0,0]:[...d.ink.slice(1).match(/../g)!.map(c=>parseInt(c,16)),255];
      if(tool===5)d.before=data!.slice();
      const start=tool===5?d.first:d.last;
      paint(d.before,w,rect,start,end,rgba,tool===3,mask);
      if(mirror&&tool!==3)paint(d.before,w,rect,[w-1-start[0],start[1]],[w-1-end[0],end[1]],rgba,false,mask);
      draw(composite(book!,book!.frame,d.before));
    }
    d.last=end;
  }
  const changed=book&&dirty(book);
  const pixelsChanged=merged?.some((v,i)=>v!==original?.[i]);
  const palette=rules?.colors && new Set(rules.colors.map(c=>c.toLowerCase()));
  const illegal=changed && merged?.some((alpha,index)=>index%4===3 && !!alpha &&
    ((rules?.binary && alpha!==255) || (!!palette && !palette.has(hex(merged!.subarray(index-3,index))))));
  const locked=busy||!!candidate||!!restore||leaving||head!==null;
  const swatches=useMemo(()=>{
    if(!a)return ["#201c39","#555568","#a7b3cc","#ffffff","#843c66","#ff657a","#ff9d54","#ffdb64","#b6fa73","#37c390","#58efd0","#68ccfa","#1946ee","#7165e4","#b58cf4","#ffd1e9","#8e593c","#dd9862"];
    if(rules?.colors)return rules.colors;
    const counts=new Map<string,number>();
    if(original)for(let i=0;i<original.length;i+=4){
      if(!original[i+3])continue;
      const k=hex(original.subarray(i,i+3));
      counts.set(k,(counts.get(k)??0)+1);
    }
    return [...counts.keys()].sort((a,b)=>counts.get(b)!-counts.get(a)!).slice(0,24);
  },[a,rules,original]);
  const writable=!unavailable&&(!!rules||!!crop&&!!original)&&localTools&&!offline&&!summary?.running;
  const undo=()=>{if(book&&!locked&&past.length){setFuture([...future,book]);store(past.at(-1)!);setPast(past.slice(0,-1))}};
  const redo=()=>{if(book&&!locked&&future.length){setPast([...past,book]);store(future.at(-1)!);setFuture(future.slice(0,-1))}};
  async function recolor(){
    if(!a||request.current||loop.length||!selection||!original||!writable||changed||locked||mode||compare||instruction.trim().length<3)return;
    const controller=new AbortController();
    request.current=controller;setBusy(true);say(t("Agent 正在调整选区配色","Agent is recoloring the selection"));
    try{
      const result=await regionalPalette(url,projectId,a,atlas.current!,selection,instruction.trim(),controller.signal,frame);
      if(controller.signal.aborted)return;
      setBook(single(extract(result.data)));setCandidate(result.id);
      say(t("候选已验证，原版仍生效","Candidate verified. Original remains active"));
    }catch{
      if(!controller.signal.aborted)say(t("未能验证候选，请查看项目任务记录","Could not verify candidate. Check the job history"));
    }finally{request.current=null;setBusy(false)}
  }
  const canSaveProject=!!book&&version!==undefined&&!locked&&!unavailable&&localTools&&!offline&&
    !summary?.running&&!mode&&!compare&&!conflict;
  async function saveProject(){
    if(!book||drag.current)return;
    if(!a){if(!locked)store(book);return}
    if(!canSaveProject)return;
    setBusy(true);say("");
    try{
      const document=serialize(book,w,h);
      const saved=await post<{version:number}>(projectUrl,{sourceRevisionId:a.revisionId,
        sha256:a.sha256,frame:crop?frame:undefined,expectedVersion:version,document});
      if(saved.version!==version+1)throw Error("version");
      setVersion(saved.version);setBaseline(book);sessions.delete(key);
      try{
        const raw=localStorage.getItem(key);
        if(raw===localCopy.current)localStorage.removeItem(key);
        localCopy.current=null;
        warn(false);
      }catch{warn(true)}
      say(t("工程已保存","Project saved"));
    }catch(e){
      if(e instanceof ApiError&&e.message==="revision_conflict")setConflict(true);
      else say(t("工程保存失败，编辑内容仍保留，请重试","Project save failed. Your edits are still here. Retry."));
    }finally{setBusy(false)}
  }
  const canReview=!busy&&!restore&&!leaving&&!compare&&!mode&&head===null&&!unavailable&&localTools&&!offline&&!summary?.running&&
    (multi?version!==undefined&&!conflict&&(!!candidate||!illegal):writable&&(!crop||!!candidate)&&!!pixelsChanged&&!illegal&&changed);
  async function save(){
    if(!a||!workspace||!canReview||!merged||!book||drag.current)return;
    setBusy(true);
    try{
      if(candidate){
        await post(url+"/reviews",{revisionId:candidate,decision:"approve",expectedActiveRevisionId:a.revisionId,reason:null});
        try{if(localStorage.getItem(key)===localCopy.current)localStorage.removeItem(key)}catch{}
        sessions.delete(key);onAdopted?.(candidate);workspace.refresh();close();
      }else if(multi){
        const result=await post<{id:string;version:number}>(url+"/pixel-candidates",{
          sourceRevisionId:a.revisionId,sha256:a.sha256,frame:crop?frame:undefined,
          expectedVersion:version,document:serialize(book,w,h)
        });
        if(!result.id||result.version!==version!+1)throw Error("candidate");
        setVersion(result.version);setCandidate(result.id);
        say(t("动画候选已保存。采用后可在素材库播放并继续编辑。","Animation candidate saved. Adopt to play and edit it from the library."));
      }else{
        const encoded=png(merged,w,h);
        if(encoded.length>950000){say(t("超出 950000 字符上限，请下载副本","Too large. Download a copy"));return}
        const result=await post<{id:string}>(url+"/revision-imports",{sourceRevisionId:a.revisionId,png:encoded});
        setCandidate(result.id);say(t("候选已保存，原版仍生效","Candidate saved. Original remains active"));
      }
    }catch(e){
      if(multi&&e instanceof ApiError&&e.message==="revision_conflict")setConflict(true);
      else say(multi?t("动画提交失败，请检查所有帧的色板、透明度与素材版本。","Check the palette, transparency and source revision for all frames."):t("提交失败，请检查版本和色板","Check revision and palette")+" · "+(e as Error).message)
    }
    finally{setBusy(false)}
  }
  function exitFreeSize(){
    if(book&&!a)sessions.set(key,{book,past,future,tool,candidate:""});
  }
  function exit(discard=false){
    if(busy)return;
    if(discard){
      try{if(localStorage.getItem(key)===localCopy.current)localStorage.removeItem(key)}catch{warn(true)}
      sessions.delete(key);
    }else if(book&&!restore&&(!baseline||unsaved(book)||candidate)){
      sessions.delete(key);
      if(sessions.size>=3)sessions.delete(sessions.keys().next().value!);
      sessions.set(key,{version,book,past,future,selection,tool,candidate,loop});
    }
    close();
  }
  function requestExit(){
    play(null);showLayers(false);
    if(book&&unsaved(book)&&!candidate&&!restore)setLeaving(true);
    else exit();
  }
  return <dialog ref={dialog} aria-label={a?t("像素精修","Pixel retouch"):title} className="v2-editor pf-retouch" data-dark={dark} onKeyDown={e=>{
    if(e.target instanceof HTMLInputElement||e.target instanceof HTMLSelectElement||drag.current)return;
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="s"){e.preventDefault();void saveProject();return}
    if(e.key==="Escape"&&layersOpen){e.preventDefault();showLayers(false);return}
    if(e.key===" "&&multi&&book&&(head!==null||!locked)&&!(e.target instanceof HTMLButtonElement)){
      e.preventDefault();if(!e.repeat)startPlayback(head===null?book.frame:null);return;
    }
    if(locked)return;
    if(multi&&book&&(e.key==="["||e.key==="]")&&!e.ctrlKey&&!e.metaKey&&!e.altKey){
      e.preventDefault();
      choose({...book,frame:e.key==="["?(book.frame===first?last:book.frame-1):(book.frame===last?first:book.frame+1)});
      return;
    }
    if(e.key.toLowerCase()==="x"&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&!e.repeat){swap();return}
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="z"){e.preventDefault();e.shiftKey?redo():undo();return}
    const index="beigmlq".indexOf(e.key.toLowerCase());
    if(index>=0&&!e.metaKey&&!e.ctrlKey&&!e.altKey){setTool(index);setMode(0);setCompare(false)}
  }} onCancel={e=>{e.preventDefault();if(request.current){request.current.abort();close()}else if(!busy)requestExit()}}>
    <header><img src="/home/mark.svg" alt="" width="26"/><strong>{title||t("像素精修","Pixel retouch")}</strong>
      {a?<small>{w} × {h} px</small>:<select className="rt-size" aria-label={t("画布尺寸","Canvas size")} disabled={locked||volatile&&!!book&&unsaved(book)}
        onChange={e=>{if(!drag.current){exitFreeSize();resize?.(Number(e.target.value))}}} value={size}>
        {[16,32,64,128].map(n=><option key={n} value={n}>{n} × {n}</option>)}
      </select>}
      <button disabled={locked||!past.length} onClick={undo}><Icon name="undo"/>{t("撤销","Undo")}</button>
      <button disabled={locked||!future.length} onClick={redo}><Icon name="redo"/>{t("重做","Redo")}</button>
      <button disabled={busy&&!request.current} onClick={()=>{if(request.current){request.current.abort();close()}else requestExit()}}><Icon name="close"/>{t("关闭","Close")}</button>
      {localTools&&<button className="rt-project-save" title={t("保存所有图层与帧 · Ctrl+S","Save all layers and frames · Ctrl+S")} disabled={!canSaveProject} onClick={saveProject}>
        <Icon name="layers"/>{t("保存工程","Save project")}</button>}
      {a&&<button className="rt-save" disabled={!canReview} onClick={save}>
        <Icon name={candidate?"check":"clipboard"}/>{candidate?t("采用候选","Adopt candidate"):multi&&version===undefined?t("动画草稿","Animation draft"):crop&&!multi?t("单帧草稿","Frame draft"):t("保存候选","Save candidate")}</button>}
    </header>
    {leaving&&<div className="rt-warning" role="alert">
      <strong>{t("尚未保存的更改","Unsaved changes")}</strong>
      <button onClick={()=>setLeaving(false)}>{t("继续编辑","Keep editing")}</button>
      <button disabled={volatile} onClick={()=>exit()}>{t("保留本机草稿","Keep local draft")}</button>
      <button onClick={()=>exit(true)}>{t("放弃更改","Discard changes")}</button>
    </div>}
    {restore&&<div className="rt-warning">{restoreStale?t("本机草稿与服务端版本不同。恢复后可手动保存，放弃则打开服务端版本。","Local draft differs from the server. Restore to edit it, or discard to open the server copy."):t("发现本机草稿","Local draft found")}
      <button onClick={()=>{try{const next=restoreBook(restore,w,h);commit(next)}catch{say(t("草稿损坏","Corrupt draft"))}}}>{t("恢复","Restore")}</button>
      <button onClick={()=>store(baseline??single(original!))}>{t("放弃","Discard")}</button></div>}
    {data&&book&&<>
      <div className="rt-rail">
        {[t("铅笔","Pencil"),t("橡皮","Erase"),t("取色","Pick"),t("填充","Fill"),t("框选","Select"),t("直线","Line"),t("套索","Lasso")].map((label,i)=>
          <button key={i} disabled={locked} title={label+" · "+"BEIGMLQ"[i]} aria-label={label} aria-pressed={tool===i} onClick={()=>{setTool(i);setMode(0);setCompare(false)}}><Icon name={toolIcons[i]!}/><span>{label}</span><kbd>{"BEIGMLQ"[i]}</kbd></button>)}
      </div>
      <div className="rt-colors">
        <figure>
          <figcaption>{t("实时预览","Preview")} {[1,2,4].map(n=><button key={n} aria-pressed={scale===n} onClick={()=>setScale(n)}>{n}×</button>)}</figcaption>
          <div><img width={w*scale} height={h*scale} alt={scale===1?t("原尺寸","Actual size"):scale+"×"} src={preview(shown!,w,h)}/></div>
        </figure>
        <aside className="rt-layer-wrap" data-open={layersOpen}>
          <button className="rt-mobile-layers" onClick={()=>showLayers(false)}>{t("收起图层","Close layers")}</button>
          <LayerPanel {...{b:book,w,h,t,locked,commit,choose}}/>
        </aside>
        <b>{t("画笔颜色","Ink")}</b>
        <label style={{backgroundColor:color}}><input aria-label={t("颜色","Color")} type="color" value={color} disabled={locked||!!rules?.colors} onChange={e=>setColor(e.target.value)}/></label>
        <button className="rt-swap" disabled={locked} onClick={swap} aria-label={t("交换主副色","Swap colors")} title={t("交换主副色 · X","Swap colors · X")}><i style={{background:secondary}}/>X</button>
        <code>{color.toUpperCase()}</code>
        <b>{t("素材色板","Palette")}</b>
        <div>{swatches.map(c=><button key={c} disabled={locked} title={c} aria-label={c} aria-pressed={c.toLowerCase()===color.toLowerCase()} style={{background:c}} onContextMenu={e=>{e.preventDefault();if(!locked)setSecondary(c)}} onClick={()=>{setColor(c);if(tool===1||tool===2)setTool(0)}}/>)}</div>
        <button disabled={locked} aria-pressed={mirror} onClick={()=>setMirror(!mirror)}><Icon name="reflect"/>{t("镜像绘制","Mirror")}</button>
        {selection&&!selecting&&<button disabled={locked} onClick={()=>{select(undefined);setLoop([]);setMode(0)}}>{t("取消选区","Deselect")}</button>}
        <p className="rt-hint">{t("右键绘制副色，右键点击色板设置副色。按住 Alt 点击画布临时取色。","Right-click to paint or select the secondary color. Alt-click to sample.")}</p>
      </div>
      <div className="rt-stage">
      <div className="rt-scale">
       <code ref={position}>X –  Y –</code>
       <button aria-pressed={grid} onClick={()=>setGrid(!grid)}><Icon name="grid"/>{t("网格","Grid")}</button>
       <button onClick={()=>setZoom(Math.max(.5,zoom/2))}>−</button>
       <button onClick={()=>setZoom(1)}>{zoom*100}%</button>
       <button onClick={()=>setZoom(Math.min(8,zoom*2))}>＋</button>
      </div>
      <div className="rt-paper"><div data-grid={grid} style={{width:"min("+zoom*94+"cqw,"+zoom*94*w/h+"cqh)",backgroundSize:(100/w)+"% "+(100/h)+"%"}}>
        <canvas width={w} height={h} ref={canvas} onContextMenu={e=>e.preventDefault()} onPointerLeave={()=>{
          if(cursor.current)cursor.current.hidden=true;
          if(position.current)position.current.textContent="X –  Y –";
        }} onPointerDown={e=>{
          if(locked||compare||mode||drag.current||(e.button!==0&&e.button!==2))return;
          const start=coords(e);
          locate(start);
          if(tool===2||e.altKey){
            const i=4*(start[1]*w+start[0]),sample=hex(merged!.slice(i,i+3));
            if(!merged![i+3]||(palette&&!palette.has(sample)))return;
            if(e.button===2)setSecondary(sample);else setColor(sample);
            if(!e.altKey)setTool(0);
            return;
          }
          if(hidden&&![4,6].includes(tool))return;
          if(e.button===2&&![0,3,5].includes(tool))return;
          e.currentTarget.setPointerCapture(e.pointerId);
          if(tool===4||tool===6){setSelecting(true);outline.current=[start];setLoop(tool===6?[start]:[]);select(undefined)}
          drag.current={first:start,last:start,before:data.slice(),pointer:e.pointerId,ink:e.button===2?secondary:color};
          move(e);
          if(tool===3){const result=drag.current.before;drag.current=null;edit(result)}
        }} onPointerMove={move} onPointerUp={e=>{
          if(drag.current?.pointer===e.pointerId){move(e);
            if(tool===6){
              const path=outline.current;
              if(path.length>=3&&lasso(path,w,h).some(Boolean)){
                const xs=path.map(p=>p[0]),ys=path.map(p=>p[1]);
                select([Math.min(...xs),Math.min(...ys),Math.max(...xs)+1,Math.max(...ys)+1]);
              }else setLoop([]);
            }
            const result=drag.current.before;drag.current=null;edit(result)}
        }} onLostPointerCapture={e=>{if(!drag.current||e.pointerId===drag.current.pointer){drag.current=null;setSelecting(false);draw(shown!)}}}/>
        {multi&&onion&&!compare&&head===null&&<img className="rt-onion" alt="" draggable={false}
          src={preview(frames[book.frame===first?last:book.frame-1],w,h)}/>}
        <i hidden ref={cursor} className="rt-cursor" style={{width:100/w+"%",height:100/h+"%"}}/>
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
      <Timeline stage={stage} setStage={setScope} review={!!candidate&&!busy} {...{b:book,w,h,t,locked,commit,choose,frames,head,onion}} toggleOnion={()=>toggle(!onion)} play={startPlayback}
        openLayers={()=>showLayers(!layersOpen)}
        importFrames={sourceFrames&&sourceFrames.length>1&&!changed&&fits(1,sourceFrames.length,w*h*4)&&
          sourceFrames.every(f=>f.rect[2]===w&&f.rect[3]===h&&f.rect[0]>=0&&f.rect[1]>=0&&f.rect[0]+w<=sourceWidth&&f.rect[1]+h<=sourceHeight)?importFrames:undefined}/>
      <div className="rt-foot">
        {a&&selection&&!loop.length&&!selecting&&writable&&!candidate&&!changed&&!mode&&!compare&&<div className="rt-agent">
          <input aria-label={t("选区改色指令","Selection prompt")} placeholder={t("如：把火焰改成金色","Recolor the flames gold")} disabled={busy} maxLength={1000} value={instruction} onChange={e=>type(e.target.value)}/>
          <button disabled={busy||instruction.trim().length<3} onClick={recolor}><Icon name="sparkles"/>{t("AI 选区改色","AI recolor")}</button>
        </div>}
        {[t("当前","Current"),t("暖调","Warm"),t("冷调","Cool"),t("异色","Shift")].slice(0,selection?1:4).map((label,i)=>
          <button key={i} disabled={locked} aria-pressed={!compare&&mode===i} onClick={()=>{setMode(i);setCompare(false)}}>{label}</button>)}
        {mode>0&&!compare&&<button disabled={locked||hidden} onClick={()=>edit(tinted!)}>{t("应用配色","Apply colors")}</button>}
        {a&&<button aria-pressed={compare} disabled={busy||head!==null} onClick={()=>setCompare(!compare)}>{t("查看原版","Original")}</button>}
        {!candidate&&!busy&&<a download={(a?.revisionId??"PixelForge-"+size)+(frame===undefined?"":"-"+(frame+1))+".png"} href={preview(shown!,w,h)}
          onClick={e=>{e.preventDefault();downloadPng(png(shown!,w,h),e.currentTarget.download)}}><Icon name="download"/>{t("下载副本","Download copy")}</a>}
      </div>
    </>}
    <output>
      {!a&&(!volatile?t("每种尺寸的草稿单独保存在当前浏览器","Drafts are saved in this browser by canvas size"):t("浏览器存储不可用，请下载副本。","Storage unavailable. Download a copy."))}
      {conflict?t("工程版本已变化，未覆盖服务端。请保留草稿并重新打开。 ","Project changed. Keep your draft and reopen. "):
        version!==undefined?t("服务端 v","Server v")+version+" · ":localTools&&book?t("仅本机 · ","Local only · "):""}
      {hidden?t("当前图层不可见 · ","Hidden layer · "):""}
      {a&&(multi?t("可导出动画 PNG 或精灵图 · ","Export APNG or sprite sheet · "):book&&book.layers.length>1?t("候选将合并可见图层 · ","Candidate flattens visible layers · "):"")}
      {unavailable?t("版本已变化，请关闭后重新选择。","Revision changed. Close and select it again."):crop&&!candidate&&!multi?t("可下载单帧，框选原图可用 AI 改色。 ","Download a frame or select original pixels for AI recoloring. "):""}
      {illegal?t("超出项目色板或透明度范围","Outside project palette or alpha rules"):message}{" "}
      {a&&!candidate&&book&&unsaved(book)?volatile?t("仅当前页面","Session only"):t("本机草稿","Local draft"):baseline&&!!version&&!message?t("工程已保存","Project saved"):""}
    </output>
  </dialog>;
}

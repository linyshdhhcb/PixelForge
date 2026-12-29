"use client";
import { type Locale, uiText } from "../i18n/locale";
import "./region-preview.css";
import {useEffect,useRef,useState} from "react";

type Props={src:string|HTMLCanvasElement;rects:readonly (readonly number[])[];kind:"frame"|"tile"|"pixel"|"voxel";locale: Locale};
type Point=[number,number];
export function RegionPreview(props:Props){
  const [open,setOpen]=useState(false);
  if(!props.rects.length||props.rects.length>256)return null;
  return <details onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>{uiText(props.locale, "选区换色预览", "Preview regional recolor")}</summary>
    {open&&<Editor {...props}/>}
  </details>;
}
function Editor({src,rects,kind,locale}:Props){
  const [sheet,setSheet]=useState<HTMLCanvasElement>();
  const [failed,fail]=useState(false);
  const [first,start]=useState(0),[last,end]=useState(0);
  const [a,anchor]=useState<Point>([0,0]),[b,focus]=useState<Point>([0,0]);
  const [color,choose]=useState("#ff9060");
  const [show,preview]=useState(false);
  const canvas=useRef<HTMLCanvasElement>(null);
  const [,,w=0,h=0]=rects[first]!;
  const x=Math.min(a[0],b[0]),y=Math.min(a[1],b[1]),width=Math.abs(a[0]-b[0])+1,height=Math.abs(a[1]-b[1])+1;
  useEffect(()=>{
    let dead=false;
    const img=new Image();
    async function read(){
      if(typeof src!=="string"){setSheet(src);return;}
      img.src=src;
      await img.decode();
      if(dead)return;
      if(img.naturalWidth*img.naturalHeight>4194304)throw Error();
      const c=document.createElement("canvas");
      c.width=img.naturalWidth;c.height=img.naturalHeight;
      c.getContext("2d")!.drawImage(img,0,0);
      setSheet(c);
    }
    void read().catch(()=>{if(!dead)fail(true);});
    return ()=>{dead=true;img.removeAttribute("src");};
  },[src]);
  const valid=sheet&&rects.every(r=>r.length===4&&r.every(Number.isInteger)&&r[0]!>=0&&r[1]!>=0&&
    r[2]===w&&r[3]===h&&w>0&&h>0&&w<=512&&h<=512&&r[0]!+w<=sheet.width&&r[1]!+h<=sheet.height);
  const [plane,inspect]=useState(0);
  const [px=0,py=0]=rects[plane]!;
  useEffect(()=>{
    if(!valid||!canvas.current)return;
    const ctx=canvas.current.getContext("2d")!;
    ctx.clearRect(0,0,w,h);
    ctx.drawImage(sheet,px,py,w,h,0,0,w,h);
    if(show){
      ctx.globalCompositeOperation="source-atop";
      ctx.fillStyle=color;ctx.fillRect(x,y,width,height);
      ctx.globalCompositeOperation="source-over";
    }
  },[valid,sheet,show,px,py,w,h,x,y,width,height,color]);
  if(failed||sheet&&!valid)return <p role="alert">{uiText(locale, "此图无法安全定位选区", "Region unavailable")}</p>;
  if(!sheet)return <p role="status">…</p>;
  function point(e:React.PointerEvent<HTMLCanvasElement>):Point{
    const r=e.currentTarget.getBoundingClientRect();
    return [Math.max(0,Math.min(w-1,Math.floor((e.clientX-r.left)*w/r.width))),
      Math.max(0,Math.min(h-1,Math.floor((e.clientY-r.top)*h/r.height)))];
  }
  const unit=kind==="voxel"?(uiText(locale, "切片", "Layer")):kind==="tile"?(uiText(locale, "瓦片", "Tile")):(uiText(locale, "帧", "Frame"));
  const choices=rects.map((_,i)=><option key={i} value={i}>{unit} {i+1}</option>);
  return <div className="pf-region">
    <p>{uiText(locale, "拖出矩形或用方向键定位，Shift 扩选。仅预览，不保存或计费。", "Drag or use arrows, Shift to extend. Preview only, no saves or charges.")}</p>
    {rects.length>1&&<div>
      <label>{uiText(locale, "起点", "Start")}<select value={first} onChange={e=>{
        const i=+e.target.value;start(i);end(i);inspect(i);preview(false);
      }}>{choices}</select></label>
      {kind!=="tile"&&<label>{uiText(locale, "终点", "End")}<select value={last} onChange={e=>{end(+e.target.value);inspect(first);preview(false);}}>{choices.slice(first)}</select></label>}
    </div>}
    <div style={{position:"relative",width:"100%",maxWidth:320}}>
      <canvas width={w} height={h} ref={canvas} tabIndex={0} aria-label={uiText(locale, "原生选区", "Native region")}
        style={{display:"block",width:"100%",height:"auto",touchAction:"none",imageRendering:"pixelated",cursor:"crosshair"}}
        onPointerDown={e=>{if(!e.isPrimary)return;e.currentTarget.setPointerCapture(e.pointerId);preview(false);anchor(point(e));focus(point(e));}}
        onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))focus(point(e));}}
        onKeyDown={e=>{
          const dx=Number(e.key==="ArrowRight")-Number(e.key==="ArrowLeft"),dy=Number(e.key==="ArrowDown")-Number(e.key==="ArrowUp");
          if(!dx&&!dy)return;
          e.preventDefault();preview(false);
          const p:Point=[Math.max(0,Math.min(w-1,b[0]+dx)),Math.max(0,Math.min(h-1,b[1]+dy))];
          if(!e.shiftKey)anchor(p);focus(p);
        }}/>
      <span style={{position:"absolute",pointerEvents:"none",outline:"1px solid var(--accent)",left:x/w*100+"%",top:y/h*100+"%",width:width/w*100+"%",height:height/h*100+"%"}}/>
    </div>
    <output>X {x} · Y {y} · {width} × {height} · {unit} {first+1}–{last+1}</output>
    {first!==last&&<label>{uiText(locale, "检查", "Inspect")}<select value={plane} onChange={e=>inspect(+e.target.value)}>{choices.slice(first,last+1)}</select></label>}
    <input aria-label={uiText(locale, "预览颜色", "Preview color")} type="color" value={color} onChange={e=>choose(e.target.value)}/>
    <button type="button" className="outline" onClick={()=>preview(!show)}>{show?(uiText(locale, "还原预览", "Reset preview")):(uiText(locale, "查看换色", "Preview color"))}</button>
  </div>;
}
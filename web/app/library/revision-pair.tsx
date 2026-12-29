"use client";
import { type Locale, uiText } from "../../shared/i18n/locale";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useWorkspace } from "../../shared/layout/app-shell";

type Frame = {rect: readonly number[]; durationMs?:number};
export type Track = {label:string;src:string;kind:"still"|"animation"|"voxel";frames:Frame[]};

function position(frames:Frame[],phase:number){
  const total=frames.reduce((sum,f)=>sum+(f.durationMs||100),0);
  let remaining=phase*total;
  for(const [i,f] of frames.entries()) if((remaining-=f.durationMs||100)<0)return i;
  return frames.length-1;
}

export function RevisionPair({left,right,children}:{left?:Track;right?:Track;children:ReactNode}){
  const {locale}=useWorkspace();

  const [sync,setSync]=useState(false);
  if(!left || !right || left.kind!==right.kind) return children;
  return <>
    <button type="button" className="outline" aria-pressed={sync} onClick={()=>setSync(!sync)}>
      {sync?(uiText(locale, "独立查看", "Separate views")):(uiText(locale, "同步对照", "Sync comparison"))}
    </button>
    {sync?<Pair left={left} right={right} locale={locale}/>:children}
  </>;
}

function Pair({left,right,locale}:{left:Track;right:Track;locale: Locale}){
  const [tick,setTick]=useState(0);
  const [zoom,setZoom]=useState(2);
  const [mode,setMode]=useState("both");
  const [error,setError]=useState(false);
  const first=useRef<HTMLCanvasElement>(null),second=useRef<HTMLCanvasElement>(null);
  const [images,setImages]=useState<HTMLImageElement[]>([]);
  const voxel=left.kind==="voxel";
  const a=voxel?tick:position(left.frames,tick/1000);
  const b=voxel?tick:position(right.frames,tick/1000);
  const fa=left.frames[a]!,fb=right.frames[b]!;
  const diff=mode==="diff";
  useEffect(()=>{
    let stale=false;
    const pair=[left.src,right.src].map(src=>{const img=new Image();img.src=src;return img;});
    void Promise.all(pair.map(img=>img.decode())).then(()=>{if(!stale)setImages(pair);},()=>{if(!stale)setError(true);});
    return ()=>{stale=true;for(const img of pair)img.removeAttribute("src");};
  },[left.src,right.src]);
  useEffect(()=>{
    if(!images.length)return;
    try{
      const layers=[first.current!,second.current!].map((canvas,i)=>{
        const img=images[i]!, [x=0,y=0,w=0,h=0]=(i?fb:fa).rect;
        if(![x,y,w,h].every(Number.isInteger)||x<0||y<0||w<1||h<1||w>1024||h>1024||
          x+w>img.naturalWidth||y+h>img.naturalHeight)throw Error("Invalid comparison frame");
        canvas.width=w;canvas.height=h;
        const ctx=canvas.getContext("2d",{willReadFrequently:true})!;
        ctx.drawImage(img,x,y,w,h,0,0,w,h);
        return ctx;
      });
      if(diff && fa.rect[2]===fb.rect[2] && fa.rect[3]===fb.rect[3]){
        const w=first.current!.width,h=first.current!.height;
        const old=layers[0]!.getImageData(0,0,w,h),next=layers[1]!.getImageData(0,0,w,h).data;
        for(let j=0;j<next.length;j+=4){
          if([0,1,2,3].some(k=>old.data[j+k]!==next[j+k]))old.data.set([255,94,153,255],j);
          else old.data[j+3]=old.data[j+3]!/4;
        }
        layers[0]!.putImageData(old,0,0);
      }
    }catch{setError(true);}
  },[images,fa,fb,diff]);
  if(error)return <p role="alert">{uiText(locale, "无法读取对照图，请切回独立查看。", "Comparison unavailable. Switch to separate views.")}</p>;
  const same=fa.rect[2]===fb.rect[2]&&fa.rect[3]===fb.rect[3];
  return <section className="pf-pair" aria-label={uiText(locale, "同步预览", "Shared preview")}>
    {left.frames.length!==right.frames.length&&<p role="status">{uiText(locale, "帧数不同，按各自动画时长的相同比例对齐。", "Different frame counts. Aligned by elapsed percentage.")}</p>}
    <div className="pf-pair-tools">
      <label>{uiText(locale, "同步缩放", "Zoom")}<select value={zoom} onChange={e=>setZoom(Number(e.target.value))}>
        {[1,2,4,8].map(n=><option key={n} value={n}>{n}×</option>)}</select></label>
      <label>{uiText(locale, "查看方式", "View")}<select value={mode} onChange={e=>setMode(e.target.value)}>
        <option value="both">{uiText(locale, "并排", "Both")}</option>
        <option value="left">{left.label}</option><option value="right">{right.label}</option>
        <option disabled={!same} value="diff">{uiText(locale, "差异层", "Difference")}</option></select></label>
    </div>
    {left.kind!=="still"&&<label>{voxel?(uiText(locale, "同步方向", "Direction")):(uiText(locale, "同步进度", "Progress"))} · {voxel?tick*45+"°":Math.round(tick/10)+"%"}
      <input type="range" min={0} max={voxel?7:1000} value={tick} onChange={e=>setTick(Number(e.target.value))}/></label>}
    {diff&&<p>{!same?(uiText(locale, "尺寸不同，无法逐像素比较", "Frame sizes differ")):(uiText(locale, "粉色标出像素变化", "Pink marks changed pixels"))}</p>}
    <div className="pf-pair-images">
      {[left,right].map((track,i)=><figure key={i} hidden={i===0?mode==="right":diff||mode==="left"}>
        <figcaption>{track.label} {track.kind==="animation"&&" · "+((i?b:a)+1)+"/"+track.frames.length}</figcaption>
        <div><canvas aria-label={track.label} ref={i?second:first} style={{width:((i?fb:fa).rect[2]||0)*zoom}}/></div>
      </figure>)}
    </div>
  </section>;
}
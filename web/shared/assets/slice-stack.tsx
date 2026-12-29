"use client";
import { type Locale, uiText } from "../i18n/locale";

import { useEffect, useRef, useState } from "react";
import { VoxelRecipe, VOXEL_LIMITS } from "../../../src/contracts/voxel";
import { RegionPreview } from "./region-preview";
import { requestApi } from "../api-client";

async function loadStrip(project:string, recipe:string, signal:AbortSignal) {
  const url="/api/v1/projects/"+encodeURIComponent(project)+"/media/"+encodeURIComponent(recipe)+"/download?format=json";
  const response=await requestApi(url,{signal,mode:"same-origin",redirect:"error"});
  if(!response.ok || !response.body) throw Error();
  const reader=response.body.getReader(), bytes=new Uint8Array(VOXEL_LIMITS.recipeBytes);
  let offset=0;
  try {
    while(true){
      const chunk=await reader.read();
      if(chunk.done) break;
      if(offset+chunk.value.length>bytes.length) throw Error();
      bytes.set(chunk.value,offset);
      offset+=chunk.value.length;
    }
  } finally { await reader.cancel(); }
  const data=VoxelRecipe.parse(JSON.parse(new TextDecoder().decode(bytes.subarray(0,offset))));
  if(data.version!=="voxel-recipe/3") return null;
  const raw=atob(data.slices??""), count=raw.length/1024;
  if(!Number.isInteger(count)||count<12||count>Math.min(data.grid,40)) throw Error();
  const strip=document.createElement("canvas");
  strip.width=32;
  strip.height=count*32;
  const ctx=strip.getContext("2d")!;
  for(let i=0;i<raw.length;i++){
    const c=raw.charCodeAt(i);
    if(!c) continue;
    if(c>data.palette.length) throw Error();
    ctx.fillStyle=data.palette[c-1]!;
    ctx.fillRect(i%32,Math.floor(i/32),1,1);
  }
  return strip;
}

export function SliceStack({project,recipe,locale}:{project:string;recipe:string;locale: Locale}){
  const [open,setOpen]=useState(false), [angle,setAngle]=useState(45), [gap,setGap]=useState(2);
  const [strip,setStrip]=useState<HTMLCanvasElement|null>(), [failed,setFailed]=useState(false);
  const canvas=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    if(!open || strip!==undefined) return;
    const abort=new AbortController();
    setFailed(false);
    loadStrip(project,recipe,abort.signal).then(value=>{if(!abort.signal.aborted)setStrip(value);})
      .catch(()=>{if(!abort.signal.aborted)setFailed(true);});
    return ()=>abort.abort();
  },[project,recipe,open,strip]);
  useEffect(()=>{
    if(!open || !strip || !canvas.current) return;
    const ctx=canvas.current.getContext("2d")!;
    const n=strip.height/32, height=(n-1)*(1+gap), scale=Math.min(5,230/(height+24));
    ctx.clearRect(0,0,256,256);
    ctx.imageSmoothingEnabled=false;
    for(let z=0;z<n;z++){
      ctx.save();
      ctx.translate(128,128+(height/2-z*(1+gap))*scale);
      ctx.scale(scale,scale/2);
      ctx.rotate(angle*Math.PI/180);
      ctx.drawImage(strip,0,z*32,32,32,-16,-16,32,32);
      ctx.restore();
    }
  },[open,strip,angle,gap]);
  return <details className="pf-slice-stack" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>{uiText(locale, "切片分解", "Explore slices")}</summary>
    {failed?<p role="alert">{uiText(locale, "读取失败，收起后重试", "Close and reopen to retry")}</p>:
      strip===null?<p>{uiText(locale, "旧版模型没有切片数据", "Legacy model without slice data")}</p>:
      !strip?<p role="status">{uiText(locale, "加载中…", "Loading…")}</p>:<>
        <canvas width={256} height={256} ref={canvas} aria-label={uiText(locale, "切片堆叠", "Slice stack")}/>
        <label>{uiText(locale, "旋转", "Rotate")} · {angle}°<input type="range" min={0} max={360} value={angle} onChange={e=>setAngle(+e.target.value)}/></label>
        <label>{uiText(locale, "层间距", "Spacing")} · {gap}<input type="range" min={0} max={5} value={gap} onChange={e=>setGap(+e.target.value)}/></label>
        <RegionPreview src={strip} locale={locale} kind="voxel" rects={Array.from({length:strip.height/32},(_,i)=>[0,i*32,32,32])}/>
        <a download="slices.png" href={strip.toDataURL()}>{uiText(locale, "下载切片 PNG", "Download PNG slices")} · {strip.height/32} {uiText(locale, "层", "layers")}</a>
      </>}
  </details>;
}

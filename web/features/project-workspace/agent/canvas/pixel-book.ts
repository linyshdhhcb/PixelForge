import type {TimelineStage} from "../../../../../src/contracts/asset-plan";
import {MAX_STAGES,MAX_EVENTS,MAX_EFFECT_FRAMES,validTitle,validEffectTrack,type EffectTrack,type EffectKey} from "../../../../../src/contracts/pixel-project";
import {png,pixels,type BufferRGBA} from "./pixels";

import {composite,type Book} from "../../../../../src/lib/pixel-composite";
export {composite,type Book,type Layer} from "../../../../../src/lib/pixel-composite";
export const single=(source:BufferRGBA):Book=>({
  layers:[{name:"",visible:true,opacity:100,cells:[source]}],layer:0,frame:0,fps:8
});
export const count=(b:Book)=>b.layers[0].cells.length;
export const fits=(layers:number,frames:number,bytes:number,staged=false)=>
  layers>=1&&layers<=16&&frames>=1&&frames<=(staged?MAX_EFFECT_FRAMES:64)&&layers*frames*bytes<=16*1024*1024;

export function replaceCell(b:Book,cell:BufferRGBA):Book{
  return {...b,layers:b.layers.map((l,i)=>i!==b.layer?l:{
    ...l,cells:l.cells.map((c,j)=>j===b.frame?cell:c)
  })};
}

export function canRemove(b:Book){
  const keys=b.effect?.frames, key=keys?.[b.frame];
  if(!key||!keys)return count(b)>1;
  return !key.events.length&&keys.some((f,i)=>i!==b.frame&&f.stage===key.stage);
}
export function sameStage(b:Book,from:number,to:number){
  return !b.effect||b.effect.frames[from]?.stage===b.effect.frames[to]?.stage;
}

export function frameAction(b:Book,action:"new"|"copy"|"delete"|"left"|"right"):Book{
  const n=count(b),i=b.frame,adding=action==="new"||action==="copy";
  if(adding&&!fits(b.layers.length,n+1,b.layers[0].cells[0].length,!!b.effect))return b;
  if(action==="delete"&&!canRemove(b))return b;
  if(!adding&&action!=="delete"&&!sameStage(b,i,i+(action==="left"?-1:1)))return b;
  const frame=adding?i+1:action==="delete"?(b.effect&&!sameStage(b,i,i+1)?i-1:Math.min(i,n-2)):i+(action==="left"?-1:1);
  if(frame<0||(!adding&&frame>=n))return b;
  function adjust<T>(values:T[],blank:()=>T){
    const next=values.slice();
    if(adding)next.splice(frame,0,action==="copy"?values[i]:blank());
    else if(action==="delete")next.splice(i,1);
    else [next[i],next[frame]]=[next[frame],next[i]];
    return next;
  }
  let effect=b.effect;
  if(effect){
    const frames=adjust(effect.frames,()=>effect!.frames[i]);
    if(adding)frames[frame]={id:"pf-"+crypto.randomUUID(),stage:effect.frames[i].stage,events:[]};
    effect={...effect,frames};
  }
  return {...b,frame,...(effect&&{effect}),...(b.durations&&{durations:adjust(b.durations,()=>Math.round(1000/b.fps))}),
    layers:b.layers.map(l=>({...l,cells:adjust(l.cells,()=>new Uint8ClampedArray(l.cells[i].length))}))};
}

function withKeys(track:EffectTrack,frames:EffectKey[]):EffectTrack{
  if(!track.labels)return {...track,frames};
  const labels={...track.labels};
  for(const key of Object.keys(labels) as TimelineStage[]){
    if(!frames.some(f=>f.stage===key))delete labels[key];
  }
  return {playback:track.playback,frames,...(Object.keys(labels).length?{labels}:{})};
}

// Apply one permutation to the pixel planes, timing and event bindings.
function arrange(b:Book,order:number[],frame:number,stage?:TimelineStage):Book{
  if(!order.length)return b;
  const permute=<T,>(items:T[])=>order.map(i=>items[i]);
  const keys=b.effect&&permute(b.effect.frames);
  if(keys&&stage)keys[frame]={...keys[frame],stage};
  return {...b,frame,...(b.effect&&keys&&{effect:withKeys(b.effect,keys)}),
    ...(b.durations&&{durations:permute(b.durations)}),
    layers:b.layers.map(l=>({...l,cells:permute(l.cells)}))};
}

export function reorder(b:Book,from:number,to:number){
  if(!Number.isInteger(from)||!Number.isInteger(to)||from<0||to<0||from>=count(b)||to>=count(b)||from===to)return b;
  const order=Array.from({length:count(b)},(_,i)=>i);
  order.splice(to,0,order.splice(from,1)[0]);
  return arrange(b,order,to,b.effect?.frames[to].stage);
}

export function moveToStage(b:Book,from:number,target:TimelineStage){
  const keys=b.effect?.frames;
  if(!keys?.[from]||keys[from].stage===target)return b;
  const order=keys.map((_,i)=>i).filter(i=>i!==from);
  const insert=order.findLastIndex(i=>keys[i].stage===target)+1;
  if(!insert)return b;
  order.splice(insert,0,from);
  return arrange(b,order,insert,target);
}

export function setStageName(b:Book,id:TimelineStage,name:string){
  const track=b.effect;
  if(!track||!track.frames.some(f=>f.stage===id)||!validTitle(name)||track.labels?.[id]===name)return b;
  return {...b,effect:{...track,labels:{...track.labels,[id]:name}}};
}

export function insertStage(b:Book,name:string):Book{
  const track=b.effect;
  if(!track||!validTitle(name)||new Set(track.frames.map(f=>f.stage)).size>=MAX_STAGES||
    !fits(b.layers.length,count(b)+1,b.layers[0].cells[0].length,true))return b;
  const after=track.frames.findLastIndex(f=>f.stage===track.frames[b.frame].stage);
  const next=frameAction({...b,frame:after},"new");
  const id:TimelineStage="stage-"+crypto.randomUUID() as TimelineStage;
  const keys=next.effect!.frames;
  keys[next.frame]={...keys[next.frame],stage:id};
  return setStageName(next,id,name);
}

export function arrangeStage(b:Book,id:TimelineStage,action:"earlier"|"later"|"delete"){
  const keys=b.effect?.frames;
  if(!keys)return b;
  const stages=[...new Set(keys.map(f=>f.stage))],at=stages.indexOf(id);
  if(at<0||stages.length===1)return b;
  if(action==="delete")stages.splice(at,1);
  else {
    const to=at+(action==="earlier"?-1:1);
    if(to<0||to>=stages.length)return b;
    [stages[at],stages[to]]=[stages[to],stages[at]];
  }
  const order=stages.flatMap(stage=>keys.flatMap((f,i)=>f.stage===stage?[i]:[]));
  const selected=order.indexOf(b.frame);
  return arrange(b,order,selected>=0?selected:order.findIndex(i=>keys[i].stage===stages[Math.min(at,stages.length-1)]));
}

export function changeEvent(b:Book,source:{frame:number;index:number}|null,target:number,name:string|null){
  const track=b.effect;
  if(!track||!Number.isInteger(target)||!track.frames[target]||name!==null&&!validTitle(name))return b;
  if(source&&!track.frames[source.frame]?.events[source.index])return b;
  if(!source&&(name===null||track.frames.reduce((n,f)=>n+f.events.length,0)>=MAX_EVENTS))return b;
  const frames=track.frames.map(f=>({...f,events:f.events.slice()}));
  if(source)frames[source.frame].events.splice(source.index,1);
  if(name!==null){
    const events=frames[target].events;
    events.splice(source?.frame===target?source.index:events.length,0,name);
  }
  return {...b,effect:{...track,frames},frame:target};
}

export function mergeDown(b:Book){
  const i=b.layer;
  if(!i||!b.layers[i].visible||!b.layers[i-1].visible)return b;
  const layers=b.layers.slice(),pair={...b,layers:layers.slice(i-1,i+1)};
  const cells=layers[i].cells.map((_,j)=>composite(pair,j));
  layers.splice(i-1,2,{...layers[i-1],cells,opacity:100});
  return {...b,layers,layer:i-1};
}

export function sheet(b:Book,w:number,h:number){
  const n=count(b),stride=w*4,out=new Uint8ClampedArray(n*stride*h);
  for(let i=0;i<n;i++){
    const frame=composite(b,i);
    for(let y=0;y<h;y++)out.set(frame.subarray(y*stride,(y+1)*stride),(y*n+i)*stride);
  }
  return png(out,n*w,h);
}

const cache=new WeakMap<BufferRGBA,string>();
function encode(cell:BufferRGBA){
  const cached=cache.get(cell);
  if(cached)return cached;
  let raw="";
  for(let i=0;i<cell.length;i+=8192)raw+=String.fromCharCode(...cell.subarray(i,i+8192));
  const value=btoa(raw);
  cache.set(cell,value);
  return value;
}
export function serialize(b:Book,w:number,h:number){
  return JSON.stringify({...b,v:1,w,h,layers:b.layers.map(l=>({...l,cells:l.cells.map(encode)}))});
}
export function restoreBook(text:string,w:number,h:number):Book{
  if(text.length>24*1024*1024)throw Error("size");
  if(!text.startsWith("{")){
    const bytes=Uint8Array.from(atob(text),c=>c.charCodeAt(0));
    const view=new DataView(bytes.buffer);
    if(view.getUint32(16)!==w||view.getUint32(20)!==h)throw Error("size");
    return single(pixels(bytes,w,h));
  }
  const b=JSON.parse(text),n=b.layers?.[0]?.cells?.length,size=w*h*4;
  const valid=(x:number,max:number)=>Number.isInteger(x)&&x>=0&&x<max;
  if(b.v!==1||b.w!==w||b.h!==h||!Array.isArray(b.layers)||!fits(b.layers.length,n,size,!!b.effect)||(b.effect!==undefined&&!validEffectTrack(b.effect,n))||
    !valid(b.layer,b.layers.length)||!valid(b.frame,n)||!Number.isInteger(b.fps)||!valid(b.fps-1,30))throw Error("draft");
  const layers=b.layers.map((l:{name:string;visible:boolean;opacity:number;cells:string[]})=>{
    if(typeof l.name!=="string"||l.name.length>32||typeof l.visible!=="boolean"||
      !valid(l.opacity,101)||!Array.isArray(l.cells)||l.cells.length!==n)throw Error("layer");
    const cells=l.cells.map(s=>{
      if(typeof s!=="string"||s.length!==4*Math.ceil(size/3))throw Error("cell");
      const raw=atob(s);
      if(raw.length!==size)throw Error("cell");
      return Uint8ClampedArray.from(raw,c=>c.charCodeAt(0));
    });
    return {name:l.name,visible:l.visible,opacity:l.opacity,cells};
  });
  const durations=b.durations;
  if(durations!==undefined&&(!Array.isArray(durations)||durations.length!==n||
    durations.some((ms:number)=>!Number.isInteger(ms)||ms<1||ms>60000)))throw Error("duration");
  return {layers,layer:b.layer,frame:b.frame,fps:b.fps,...(b.effect&&{effect:b.effect}),...(durations&&{durations})};
}


const previews=new WeakMap<BufferRGBA,string>();
export function preview(cell:BufferRGBA,w:number,h:number){
  const cached=previews.get(cell);
  if(cached)return cached;
  const url="data:image/png;base64,"+png(cell,w,h);
  previews.set(cell,url);
  return url;
}

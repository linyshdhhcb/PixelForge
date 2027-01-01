import {EffectControls} from "./effect-controls";
import {stageName} from "../../../../../src/contracts/pixel-project";
import type {TimelineStage} from "../../../../../src/contracts/asset-plan";
import {copy} from "../../../../shared/copy/prop-copy";
import {useWorkspace} from "../../../../shared/layout/app-shell";
import {animationPng} from "./animation-png";
import {memo,useEffect,useRef,useState} from "react";
import {WorkspaceIcon as Icon} from "../../../../shared/ui/workspace-icon";
import {moveToStage,canRemove,sameStage,mergeDown,preview,reorder,count,fits,frameAction,sheet,type Book,type Layer} from "./pixel-book";
import {type BufferRGBA} from "./pixels";

type Props={b:Book;w:number;h:number;t:(zh:string,en:string)=>string;locked:boolean;
  commit:(b:Book)=>void;choose:(b:Book)=>void};
const Thumb=memo(function Thumb({cell,w,h}:{cell:BufferRGBA;w:number;h:number}){
  return <img alt="" draggable={false} src={preview(cell,w,h)}/>;
});

export function LayerPanel({b,w,h,t,locked,commit,choose}:Props){
  const {layers,layer:i}=b,l=layers[i],size=w*h*4;
  const name=(index:number)=>layers[index].name||t("图层 ","Layer ")+(index+1);
  function update(index:number,patch:Partial<Layer>){
    commit({...b,layers:layers.map((item,j)=>j===index?{...item,...patch}:item)});
  }
  function add(){
    const next=layers.slice();
    let n=layers.length+1;
    while(layers.some((_,j)=>name(j)===t("图层 ","Layer ")+n))n++;
    next.splice(i+1,0,{name:t("图层 ","Layer ")+n,visible:true,opacity:100,
      cells:l.cells.map(()=>new Uint8ClampedArray(size))});
    commit({...b,layers:next,layer:i+1});
  }
  function move(to:number){
    const next=layers.slice();
    [next[i],next[to]]=[next[to],next[i]];
    commit({...b,layer:to,layers:next});
  }
  const [rename,setRename]=useState(false);
  return <section className="rt-layers">
    <header><Icon name="layers"/>{t("图层","Layers")} · {layers.length}
      <button disabled={locked||!fits(layers.length+1,count(b),size,!!b.effect)} onClick={add}>{t("新建图层","Add layer")}</button>
    </header>
    <div className="rt-stack">{layers.map((item,j)=>
      <div key={j} data-active={i===j}>
        <input type="checkbox" aria-label={t("显示 ","Show ")+name(j)} checked={item.visible} disabled={locked}
          onChange={()=>update(j,{visible:!item.visible})}/>
        <button disabled={locked} aria-pressed={i===j} onClick={()=>{setRename(false);choose({...b,layer:j})}}>
          <Thumb cell={item.cells[b.frame]} w={w} h={h}/><span>{name(j)}</span>
        </button>
      </div>).reverse()}</div>
    {rename&&<input autoFocus key={i} maxLength={32} aria-label={t("图层名称","Layer name")} defaultValue={name(i)}
      onKeyDown={e=>{if(e.key==="Enter"&&!e.nativeEvent.isComposing)e.currentTarget.blur();
        if(e.key==="Escape"){e.preventDefault();setRename(false)}}}
      onBlur={e=>{const v=e.target.value.trim();if(v&&v!==name(i))update(i,{name:v});setRename(false)}}/>}
    <label>{t("不透明度","Opacity")}
      <input type="range" min="0" max="100" value={l.opacity} disabled={locked}
        onChange={e=>update(i,{opacity:Number(e.target.value)})}/>{l.opacity}%</label>
    <footer>
      <button disabled={locked||i===layers.length-1} onClick={()=>move(i+1)}>{t("上移","Up")}</button>
      <button disabled={locked||i===0} onClick={()=>move(i-1)}>{t("下移","Down")}</button>
      <button disabled={locked||!i||!l.visible||!layers[i-1]?.visible} onClick={()=>commit(mergeDown(b))}>{t("向下合并","Merge")}</button>
      <button disabled={locked} aria-label={t("重命名图层","Rename layer")} onClick={()=>setRename(true)}><Icon name="edit"/></button>
      <button disabled={locked||layers.length===1} aria-label={t("删除图层","Delete layer")}
        onClick={()=>commit({...b,layer:Math.max(0,i-1),layers:layers.filter((_,j)=>i!==j)})}><Icon name="trash"/></button>
    </footer>
  </section>;
}

export function Timeline({b,w,h,t,review,locked,stage,setStage,commit,choose,head,play,frames,openLayers,importFrames,onion,toggleOnion}:Props&{
  stage?:string;setStage:(value?:string)=>void;review:boolean;onion:boolean;toggleOnion:()=>void;head:number|null;play:(frame:number|null)=>void;frames:BufferRGBA[];openLayers:()=>void;importFrames?:()=>void
}){
  const n=count(b),current=head??b.frame,canAdd=fits(b.layers.length,n+1,w*h*4,!!b.effect);
  const {locale}=useWorkspace();
  const phases=copy[locale].phases;
  const [manage,setManage]=useState(false);
  const label=(key:TimelineStage)=>stageName(phases,key,b.effect?.labels?.[key]);
  function select(next:Book){
    setStage(next.effect?.frames[next.frame].stage);
    choose(next);
  }
  function apply(next:Book){
    if(next===b)return;
    if(stage)setStage(next.effect?.frames[next.frame].stage);
    commit(next);
  }
  const keys=b.effect?.frames;
  const ranges=keys?.flatMap((f,i)=>keys[i-1]?.stage===f.stage?[]:[{stage:f.stage,index:i}]);
  const ms=(i:number)=>b.durations?.[i]??Math.round(1000/b.fps);
  const time=(start:number,end:number)=>frames.slice(start,end).reduce((sum,_,i)=>sum+ms(start+i),0);
  const active=keys?.[current];
  const event=active?.events.join(", ");
  const duration=b.durations?.[b.frame]??Math.round(1000/b.fps);
  const dragged=useRef<number|null>(null);
  const strip=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const row=strip.current,el=row?.children[current] as HTMLElement|undefined;
    if(!row||!el)return;
    if(el.offsetLeft<row.scrollLeft||el.offsetLeft+el.offsetWidth>row.scrollLeft+row.clientWidth)
      row.scrollLeft=el.offsetLeft-(row.clientWidth-el.offsetWidth)/2;
  },[current,stage]);
  function downloadAnimation(){
    const a=document.createElement("a");
    a.download="animation-"+w+"x"+h+".png";
    const url=URL.createObjectURL(new Blob([animationPng(b,w,h)],{type:"image/apng"}));
    a.href=url;
    a.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  function download(){
    const a=document.createElement("a");
    a.download="sprite-"+w+"x"+h+(b.durations?"":"-"+b.fps+"fps")+".png";
    a.href="data:image/png;base64,"+sheet(b,w,h);
    a.click();
  }
  return <section className="rt-time" aria-label={t("动画时间轴","Animation timeline")}>
    {manage&&!locked&&b.effect&&<EffectControls {...{b,t,label,canAdd,apply}} choose={select} close={()=>setManage(false)}/>}
    {ranges&&active&&<nav className="rt-phases" aria-label={t("特效阶段","Effect stages")}>
      <button className="rt-manage" disabled={locked} onClick={()=>setManage(true)}><Icon name="settings"/>{t("阶段与事件","Stages and events")}</button>
      <button aria-pressed={!stage} disabled={locked&&!review||head!==null} onClick={()=>{setStage();choose({...b,frame:0})}}>
        {phases.sequence}<small>{time(0,n)} ms</small></button>
      {ranges.map((r,i)=><button key={r.stage} aria-pressed={stage===r.stage} data-active={active.stage===r.stage}
        onDragOver={e=>{if(dragged.current!==null)e.preventDefault()}}
        onDrop={e=>{e.preventDefault();if(!locked&&dragged.current!==null)apply(moveToStage(b,dragged.current,r.stage));dragged.current=null}}
        disabled={locked&&!review||head!==null} onClick={()=>{setStage(r.stage);choose({...b,frame:r.index})}}>
        {label(r.stage)}<small>{time(r.index,ranges[i+1]?.index??n)} ms</small></button>)}
      <span>{label(active.stage)} · {time(0,current)} ms{event&&" · "+t("事件 ","Event ")+event}</span>
    </nav>}
    <header>
      <button className="rt-mobile-layers" onClick={openLayers}><Icon name="layers"/>{t("图层","Layers")}</button>
      <button disabled={n<2||(locked&&!review&&head===null)} onClick={()=>play(head===null?b.frame:null)}>
        {head===null?<><Icon name="play"/>{t("播放","Play")}</>:t("暂停","Pause")}</button>
      <select aria-label={t("帧率","Frame rate")} disabled={locked} value={b.durations?"source":b.fps} onChange={e=>commit({...b,durations:undefined,fps:Number(e.target.value)})}>
        {b.durations&&<option value="source">{t("逐帧","Per frame")}</option>}
        {Array.from({length:30},(_,i)=><option key={i} value={i+1}>{i+1} FPS</option>)}
      </select>
      <button disabled={locked||!canAdd} onClick={()=>commit(frameAction(b,"new"))}>{t("新建帧","New frame")}</button>
      <button disabled={locked||!canAdd} onClick={()=>commit(frameAction(b,"copy"))}>{t("复制帧","Duplicate")}</button>
      {importFrames&&<button disabled={locked} onClick={importFrames}>{t("载入原动画","Load animation")}</button>}
      {n>1&&<label className="rt-delay"><input key={b.frame+"-"+duration} type="number" min={1} max={60000}
        aria-label={t("当前帧时长（毫秒）","Frame duration (ms)")} defaultValue={duration} disabled={locked}
        onKeyDown={e=>{if(e.key==="Enter")e.currentTarget.blur()}}
        onBlur={e=>{
          const ms=e.target.valueAsNumber;
          if(!Number.isInteger(ms)||ms<1||ms>60000){e.target.value=String(duration);return}
          if(ms===duration)return;
          const durations=b.durations?.slice()??Array<number>(n).fill(duration);
          durations[b.frame]=ms;
          commit({...b,durations});
        }}/>ms</label>}
      {n>1&&<button disabled={locked} title={t("叠加上一帧","Overlay previous frame")} aria-pressed={onion} onClick={toggleOnion}>{t("洋葱皮","Onion skin")}</button>}
      <button disabled={locked||!b.frame||!sameStage(b,b.frame,b.frame-1)} onClick={()=>commit(frameAction(b,"left"))}>{t("前移","Earlier")}</button>
      <button disabled={locked||b.frame===n-1||!sameStage(b,b.frame,b.frame+1)} onClick={()=>commit(frameAction(b,"right"))}>{t("后移","Later")}</button>
      <button aria-label={t("删除帧","Delete frame")} title={active?.events.length?t("保留事件帧","Event frame protected"):undefined} disabled={locked||!canRemove(b)} onClick={()=>commit(frameAction(b,"delete"))}><Icon name="trash"/></button>
      {n>1&&<button onClick={downloadAnimation}><Icon name="download"/>{t("动画 PNG","Animated PNG")}</button>}
      {n>1&&<button onClick={download}><Icon name="download"/>{t("导出精灵图","Export sheet")}</button>}
    </header>
    <div ref={strip}>{frames.map((cell,j)=><button key={j} disabled={locked} aria-pressed={current===j}
      hidden={!!stage&&keys?.[j]?.stage!==stage} data-event={!!keys?.[j]?.events.length}
      data-boundary={!!keys&&keys[j-1]?.stage!==keys[j]?.stage}
      draggable={!locked} onDragStart={e=>{dragged.current=j;e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("text/plain",String(j))}}
      onDragOver={e=>{if(dragged.current!==null)e.preventDefault()}} onDragEnd={()=>dragged.current=null}
      onDrop={e=>{e.preventDefault();if(!locked&&dragged.current!==null)apply(reorder(b,dragged.current,j));dragged.current=null}}
      title={keys?[label(keys[j].stage),ms(j)+" ms",...keys[j].events].join(" · "):b.durations?b.durations[j]+" ms":undefined}
      aria-label={t("第 "+(j+1)+" 帧","Frame "+(j+1))} onClick={()=>choose({...b,frame:j})}>
      <Thumb cell={cell} w={w} h={h}/><small>{j+1}</small></button>)}</div>
  </section>;
}

import {useLayoutEffect,useRef,useState} from "react";
import {MAX_EVENTS,MAX_STAGES,validTitle} from "../../../../../src/contracts/pixel-project";
import type {TimelineStage} from "../../../../../src/contracts/asset-plan";
import {WorkspaceIcon as Icon} from "../../../../shared/ui/workspace-icon";
import {arrangeStage,changeEvent,insertStage,moveToStage,setStageName,type Book} from "./pixel-book";

type Props={
  b:Book;t:(zh:string,en:string)=>string;label:(id:TimelineStage)=>string;
  apply:(next:Book)=>void;choose:(next:Book)=>void;close:()=>void;canAdd:boolean;
};

export function EffectControls({b,t,label,apply,choose,close,canAdd}:Props){
  const ref=useRef<HTMLDialogElement>(null);
  useLayoutEffect(()=>{
    const node=ref.current!;
    node.showModal();
    return ()=>node.close();
  },[]);
  const keys=b.effect!.frames;
  const stages=[...new Set(keys.map(k=>k.stage))];
  const id=keys[b.frame].stage,index=stages.indexOf(id);
  const [confirm,ask]=useState(false);
  const [destination,setDestination]=useState("");
  const [editing,setEditing]=useState<{frame:number;index:number}|null>(null);
  const [name,setName]=useState("");
  const [target,setTarget]=useState(b.frame);
  const [title,setTitle]=useState(label(id));
  let total=0;
  const timeline=keys.map((key,i)=>{
    const start=total,ms=b.durations?.[i]??Math.round(1000/b.fps);
    total+=ms;
    return {...key,start,ms,i};
  });
  const events=timeline.flatMap(f=>f.events.map((text,j)=>({text,frame:f.i,index:j,start:f.start})));
  const current=timeline.filter(k=>k.stage===id);
  const stageEvents=current.reduce((n,f)=>n+f.events.length,0);
  const frameText=(i:number)=>"#"+(i+1)+" · "+label(keys[i].stage)+" · "+timeline[i].start+" ms";
  function resetEvent(i:number){setEditing(null);setName("");setTarget(i)}
  function change(next:Book,navigate=false){
    if(next===b)return;
    const track=next.effect!,key=track.frames[next.frame].stage;
    setTitle(track.labels?.[key]??label(key));
    ask(false);setDestination("");resetEvent(next.frame);
    if(navigate)choose(next);else apply(next);
  }
  function addStage(){
    let number=stages.length+1;
    const prefix=t("阶段 ","Stage ");
    while(stages.some(k=>label(k)===prefix+number))number++;
    change(insertStage(b,prefix+number));
  }
  const titleOK=validTitle(title.trim())&&stages.every(k=>k===id||label(k)!==title.trim());
  return <dialog className="rt-effects" ref={ref} aria-label={t("阶段与事件","Stages and events")}
    onCancel={e=>{e.stopPropagation();e.preventDefault();close()}} onKeyDown={e=>e.stopPropagation()}>
    <div className="rt-effects-heading">
      <strong>{t("阶段与事件","Stages and events")}</strong>
      <span>{keys.length} {t("帧","frames")} · {total} ms</span>
      <button onClick={close}><Icon name="check"/>{t("完成","Done")}</button>
    </div>
    <div className="rt-effects-body">
      <section>
        <div className="rt-effect-actions">
          <strong>{t("阶段","Stages")} · {stages.length}</strong>
          <button disabled={!canAdd||stages.length>=MAX_STAGES} onClick={addStage}>{t("新增阶段","Add stage")}</button>
        </div>
        <div className="rt-phase-list">
          {stages.map((key,i)=>{
            const cells=timeline.filter(f=>f.stage===key);
            return <button key={key} aria-label={label(key)} aria-pressed={key===id}
              onClick={()=>change({...b,frame:cells[0].i},true)}>
              <small>{i+1}</small><span>{label(key)}</span>
              <small>{cells.length} {t("帧","fr")} · {cells.reduce((sum,f)=>sum+f.ms,0)} ms</small>
            </button>;
          })}
        </div>
        <div className="rt-effect-actions">
          <button disabled={!index} onClick={()=>change(arrangeStage(b,id,"earlier"))}>{t("阶段前移","Earlier")}</button>
          <button disabled={index===stages.length-1} onClick={()=>change(arrangeStage(b,id,"later"))}>{t("阶段后移","Later")}</button>
          <button disabled={stages.length===1} onClick={()=>ask(true)}><Icon name="trash"/>{t("删除阶段","Delete stage")}</button>
        </div>
        {confirm&&<div className="rt-effect-confirm" role="alert">
          <p>{label(id)} · {current.length} {t("帧","frames")} · {stageEvents} {t("个事件将一并删除","events will also be removed")}</p>
          <button onClick={()=>ask(false)}>{t("取消","Cancel")}</button>
          <button onClick={()=>change(arrangeStage(b,id,"delete"))}>{t("确认删除","Confirm deletion")}</button>
        </div>}
        <form onSubmit={e=>{e.preventDefault();if(titleOK)change(setStageName(b,id,title.trim()))}}>
          <label>{t("阶段名称","Stage name")}<input maxLength={64} value={title} onChange={e=>setTitle(e.target.value)}/></label>
          <button disabled={!titleOK||title.trim()===label(id)}>{t("重命名","Rename")}</button>
        </form>
        {!titleOK&&<small>{t("请输入不同的非空名称","Choose a distinct, nonempty name")}</small>}
        <label>{t("移动帧","Move frame")}
          <select value={b.frame} onChange={e=>change({...b,frame:Number(e.target.value)},true)}>
            {current.map(f=><option key={f.id} value={f.i}>{frameText(f.i)}</option>)}
          </select>
        </label>
        <form onSubmit={e=>{e.preventDefault();change(moveToStage(b,b.frame,destination as TimelineStage))}}>
          <label>{t("目标阶段","Destination")}
            <select value={destination} onChange={e=>setDestination(e.target.value)}>
              <option value="">{t("选择阶段","Choose a stage")}</option>
              {stages.filter(k=>k!==id).map(k=><option key={k} value={k}>{label(k)}</option>)}
            </select>
          </label>
          <button disabled={!destination}>{t("移至末尾","Move to end")}</button>
        </form>
        {current.length===1&&<small>{t("移走最后一帧会移除空阶段。","Moving the last frame removes this stage.")}</small>}
      </section>
      <section>
        <div className="rt-effect-actions">
          <strong>{t("事件","Events")} · {events.length}</strong>
          {editing&&<button onClick={()=>resetEvent(b.frame)}>{t("取消编辑","Cancel edit")}</button>}
        </div>
        <div className="rt-events-list">
          {!events.length&&<small>{t("尚无事件","No events yet")}</small>}
          {events.map(e=><div key={e.frame+"-"+e.index}>
            <button aria-label={t("编辑事件 ","Edit event ")+e.text} aria-pressed={editing?.frame===e.frame&&editing.index===e.index}
              onClick={()=>{setName(e.text);setTarget(e.frame);setEditing({frame:e.frame,index:e.index})}}>
              <span>{e.text}</span><small>{frameText(e.frame)}</small>
            </button>
            <button aria-label={t("删除事件 ","Delete event ")+e.text} onClick={()=>change(changeEvent(b,e,b.frame,null))}><Icon name="trash"/></button>
          </div>)}
        </div>
        <form className="rt-event-form" onSubmit={e=>{e.preventDefault();change(changeEvent(b,editing,target,name.trim()))}}>
          <label>{t("事件名称","Event name")}<input maxLength={64} value={name} onChange={e=>setName(e.target.value)}/></label>
          <label>{t("触发帧","Trigger frame")}
            <select value={target} onChange={e=>setTarget(Number(e.target.value))}>
              {timeline.map(f=><option key={f.id} value={f.i}>{frameText(f.i)}</option>)}
            </select>
          </label>
          <button disabled={!validTitle(name.trim())||(!editing&&events.length>=MAX_EVENTS)}>
            {editing?t("更新事件","Update event"):t("新增事件","Add event")}
          </button>
        </form>
      </section>
    </div>
  </dialog>;
}

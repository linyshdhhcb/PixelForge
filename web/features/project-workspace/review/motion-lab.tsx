import {useEffect,useRef,useState} from "react";
import {facing,movement,sampleMotion,type ApprovedMotion,type CharacterCard,type Facing} from "../../../../src/domain/production/motion-set";
import {media,useProjectWorkspace} from "../project-shell";
import {useRemote} from "../workspace-ui";
import {online} from "../../../shared/demo";

export function MotionLab(){
  const {t,base}=useProjectWorkspace();
  const [open,setOpen]=useState(false);
  const {data,error}=useRemote<{clips:ApprovedMotion[];characters?:CharacterCard[]}>(open?base+"/generation/motion-sets":null);
  const [actor,setActor]=useState("");
  if(online)return null;
  const labels=new Map(data?.clips.map(c=>[c.identity,c.displayName||c.identity]));
  const names=[...labels.keys()];
  const counts=new Map<string,number>();
  for(const label of labels.values())counts.set(label,(counts.get(label)??0)+1);
  const name=names.includes(actor)?actor:names[0];
  const card=data?.characters?.find(c=>c.identity===name);
  return <details className="pw-workflow" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>{t("角色测试场","Motion lab")}</summary>
    {open&&(name&&data?<fieldset>
      <label className="pw-field">{t("角色","Character")}<select value={name} onChange={e=>setActor(e.target.value)}>
        {names.map((n,i)=>{
          const label=labels.get(n)!;
          return <option key={n} value={n}>{label}{counts.get(label)!>1?" · "+(i+1):""}</option>;
        })}</select></label>
      {card&&<CharacterProfile card={card}/>}
      <Player key={name} clips={data.clips.filter(c=>c.identity===name)}/>
    </fieldset>:<p>{error?t("读取失败","Load failed"):data?t("暂无已批准的方向动画","No approved directional clips"):t("读取中…","Loading…")}</p>)}
  </details>
}

function CharacterProfile({card}:{card:CharacterCard}){
  const {t,projectId}=useProjectWorkspace();
  const equipment=card.features.filter(f=>f.role==="gear");
  const clothes=card.features.filter(f=>f.role!=="gear");
  const side=(key:string)=>key==="left"?t("左","Left"):key==="right"?t("右","Right"):key==="both"?t("双手","Both"):t("居中","Center");
  return <section className="pw-character-card" aria-label={t("角色造型库","Character library")}>
    <strong>{card.name} · {card.height} px</strong>
    <span>{t("惯用手","Hand")} · {side(card.hand)}</span>
    {card.costume&&<span>{t("服装颜色","Costume")} · {card.costume}</span>}
    <dl>
      <dt>{t("服饰与标记","Costume and marks")}</dt><dd>{clothes.map(f=>f.description).join(" · ")||"—"}</dd>
      <dt>{t("装备","Equipment")}</dt><dd>{equipment.map(f=>side(f.side)+" · "+f.description).join(" / ")||"—"}</dd>
    </dl>
    <details><summary>{t("来源修订与下载","Source revisions and downloads")} ({card.sources.length})</summary>
      <p>{t("原始造型","Original design")} · {card.root}</p>
      {card.sources.map(f=><p key={f.revision}><a href={"/api/v1/projects/"+projectId+"/media/"+f.fileId+"/download?format=png"} download>
        {f.action} · {f.direction} PNG</a> · <a href={"/api/v1/projects/"+projectId+"/generation/motion-sets/"+f.revision+"/layers"} download>{t("分层 ZIP","Layers ZIP")}</a> · {f.revision}</p>)}
    </details>
  </section>
}

function Player({clips}:{clips:ApprovedMotion[]}){
  const {t,projectId}=useProjectWorkspace();
  const [action,setAction]=useState(clips.find(c=>c.clip.action==="idle")?.clip.action??clips[0]!.clip.action);
  const list=clips.filter(c=>c.clip.action===action);
  const [direction,setDirection]=useState(list.find(c=>c.clip.direction==="S")?.clip.direction??list[0]!.clip.direction);
  const [offset,setOffset]=useState<Record<string,number>>({});
  const [paused,setPaused]=useState(()=>matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [failed,setFailed]=useState("");
  const current=list.find(c=>c.clip.direction===direction);
  const updatePlayback=useRef<((pause:boolean,offset:number)=>void)|null>(null);
  const screen=useRef<HTMLCanvasElement>(null);
  const pressed=useRef(new Map<string,string>());
  const count=list.some(c=>c.clip.direction.length===2)?8:4;
  const y=current?offset[current.fileId]??0:0;
  useEffect(()=>{
    const held=pressed.current;
    const clear=()=>held.clear();
    window.addEventListener("blur",clear);
    document.addEventListener("visibilitychange",clear);
    return ()=>{clear();window.removeEventListener("blur",clear);document.removeEventListener("visibilitychange",clear)};
  },[]);
  useEffect(()=>{
    const canvas=screen.current!;
    const ctx=canvas.getContext("2d")!;
    ctx.clearRect(0,0,240,128);
    delete canvas.dataset.frame;
    if(!current)return;
    const {clip,fileId}=current;
    const img=new Image();
    let frame=0,alive=true;
    let elapsed=0,last=0,stopped=true,baseline=0,loaded=false;
    updatePlayback.current=(pause,offset)=>{
      stopped=pause;
      baseline=offset;
      if(!loaded)return;
      cancelAnimationFrame(frame);
      // Keep the last displayed frame when pausing or moving the baseline.
      last=performance.now();
      draw(last);
    };
    function draw(now:number){
      if(!alive)return;
      if(!stopped)elapsed+=Math.max(0,now-last);
      last=now;
      const f=sampleMotion(clip,elapsed);
      canvas.dataset.frame=String(clip.frames.indexOf(f));
      const scale=Math.min(3,100/Math.max(f.w,f.h));
      ctx.clearRect(0,0,240,128);
      ctx.imageSmoothingEnabled=false;
      ctx.fillStyle="#477679";ctx.fillRect(0,104,240,1);
      ctx.drawImage(img,f.x,f.y,f.w,f.h,Math.round(120-f.ax*scale),Math.round(104-(f.ay+baseline)*scale),f.w*scale,f.h*scale);
      ctx.fillStyle="#aef453";ctx.fillRect(118,103,4,3);
      if(!stopped && clip.playback==="once" && elapsed>=clip.duration){
        if(clips.some(c=>c.clip.action==="idle"&&c.clip.direction===direction))setAction("idle");
      }else if(!stopped)frame=requestAnimationFrame(draw);
    }
    img.onload=()=>{if(alive){setFailed("");loaded=true;last=performance.now();draw(last)}};
    img.onerror=()=>{if(alive)setFailed(fileId)};
    img.src=media(projectId,fileId);
    return ()=>{updatePlayback.current=null;alive=false;cancelAnimationFrame(frame);img.onload=img.onerror=null};
  },[current,projectId,clips,direction]);
  useEffect(()=>{updatePlayback.current?.(paused,y)},[current,projectId,clips,direction,paused,y]);
  function press(id:string,key?:string){
    const held=pressed.current;
    if(key)held.set(id,key);else held.delete(id);
    const {dx,dy}=movement(new Set(held.values()));
    setDirection(old=>facing(dx,dy,old,count));
  }
  const keys:Record<string,string>={ArrowUp:"w",ArrowDown:"s",ArrowLeft:"a",ArrowRight:"d",KeyW:"w",KeyS:"s",KeyA:"a",KeyD:"d"};
  return <>
    <label className="pw-field">{t("动作","Action")}<select value={action} onChange={e=>{
      const next=clips.filter(c=>c.clip.action===e.target.value);
      setAction(e.target.value);
      if(!next.some(c=>c.clip.direction===direction))setDirection(next[0]!.clip.direction);
    }}>{[...new Set(clips.map(c=>c.clip.action))].map(a=><option key={a}>{a}</option>)}</select></label>
    <canvas width={240} height={128} tabIndex={0} aria-label={t("聚焦后按方向键或 WASD 转向","Focus and use arrows or WASD")}
      style={{background:"#0c1728",width:"100%",maxWidth:480,imageRendering:"pixelated"}} ref={screen}
      onBlur={()=>pressed.current.clear()}
      onKeyDown={e=>{if(!e.ctrlKey&&!e.metaKey&&!e.altKey&&keys[e.code]){e.preventDefault();press(e.code,keys[e.code])}}}
      onKeyUp={e=>press(e.code)}/>
    <output>{direction} · {!current?t("缺少该方向，不镜像","Missing view, no mirroring"):failed===current.fileId?t("图像不可用","Image unavailable"):current.clip.frames.length+t(" 帧"," frames")}</output>
    <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>
      {(["N","E","S","W","NE","SE","SW","NW"] as Facing[]).slice(0,count).map(d=>
        <button className="outline" key={d} aria-pressed={direction===d} onClick={()=>setDirection(d)}>{d}</button>)}
      <button className="outline" onClick={()=>setPaused(!paused)}>{paused?t("播放","Play"):t("暂停","Pause")}</button>
    </div>
    {current&&<label>{t("脚底偏移（仅预览）","Foot offset (preview only)")}
      <input style={{width:100}} type="range" min={-8} max={8} value={y}
        onChange={e=>setOffset({...offset,[current.fileId]:Number(e.target.value)})}/>{y}px</label>}
  </>
}

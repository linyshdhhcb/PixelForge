import {useState} from "react";
import {media} from "../project-workspace/project-shell";
import type {Controls} from "./asset-tools";

type Patch={id:string;x:number;y:number};
const indices=(n:number)=>Array.from({length:n},(_,i)=>i);
export function TerrainTool({data,prompt,project,t,run,failed,busy}:Controls){
  const [query,search]=useState("");
  const rank=({name,width,height}:Controls["data"]["sources"][number])=>
    4*Number(/草地|泥土|地块|道路|地面|地砖|地板|石板|岩壁|石墙|熔岩|地毯|草坪|grass|soil|tile|floor/i.test(name))+Number(width===height);
  const options=data.sources.filter(s=>s.width>=8&&s.height>=8).sort((a,b)=>rank(b)-rank(a));
  const [textures,change]=useState<Patch[]>(()=>options.length?[0,1].map(i=>{
    const src=options[i]??options[0]!;
    return {id:src.id,x:i&&!options[1]&&src.width>=32?16:0,y:0};
  }):[]);
  const [brush,pick]=useState(1);
  const [custom,setCount]=useState<number>();
  const count=custom??Math.min(32,Math.max(1,Number(prompt.match(/(\d+)\s*[×xX*]\s*\1(?!\d)/)?.[1]??3)));
  const [edited,draw]=useState<Record<string,number>>({});
  const [size,resize]=useState(()=>Math.min(16,...options.slice(0,2).map(o=>Math.min(o.width,o.height))));
  const [number,seed]=useState<number>();
  const value=number??Number(prompt.match(/(?:seed|种子)\s*[:：]?\s*(\d+)/i)?.[1]??87);
  const [rotation,rotate]=useState(0);
  const [roughness,roughen]=useState(.18);
  if(!options.length)return <p>{t("请先批准至少一张 8×8 以上的纹理。","Approve at least one texture of 8×8 or larger.")}</p>;
  const src=(p:Patch)=>options.find(o=>o.id===p.id)!;
  const valid=textures.every(p=>Number.isInteger(p.x)&&Number.isInteger(p.y)&&p.x>=0&&p.y>=0&&
    p.x+size<=src(p).width&&p.y+size<=src(p).height);
  const distinct=new Set(textures.map(p=>[p.id,p.x,p.y].join(":"))).size===textures.length;
  const grid=indices(count+1);
  const corners=grid.map(y=>grid.map(x=>edited[x+","+y]??(x>count/2?1:0)));
  const patch=textures[brush]!;
  const active=src(patch);
  function edit(p:Partial<Patch>){change(textures.map((old,i)=>i===brush?{...old,...p}:old))}
  function sample(p:Patch){
    const asset=src(p);
    return {backgroundImage:'url("'+media(project,asset.file)+'")',backgroundSize:asset.width/size*100+"% "+asset.height/size*100+"%",
      backgroundPosition:(asset.width===size?0:p.x/(asset.width-size)*100)+"% "+(asset.height===size?0:p.y/(asset.height-size)*100)+"%"};
  }
  return <fieldset className="pf-terrain" disabled={busy}>
    <legend>{t("纹理笔刷","Texture brushes")}</legend>
    <div className="pf-paint"><section>
    <div className="pf-tool-options">
      {textures.map((p,i)=><button type="button" key={i} onClick={()=>pick(i)} aria-pressed={i===brush}
        aria-label={t("纹理 ","Texture ")+(i+1)}><span className="pf-patch" style={sample(p)}/>{i+1}</button>)}
      <button type="button" disabled={textures.length>=8} onClick={()=>{
        const asset=options[textures.length]??active;
        change([...textures,{id:asset.id,x:0,y:0}]);pick(textures.length);
      }}>{t("添加纹理","Add")}</button>
      {textures.length>2&&<button type="button" onClick={()=>{
        const end=textures.length-1;pick(Math.min(brush,end-1));change(textures.slice(0,end));
        draw(Object.fromEntries(Object.entries(edited).filter(([,i])=>i!==end)));
      }}>{t("移除末项","Remove last")}</button>}
    </div>
    <label>{t("搜索纹理","Find texture")}<input type="search" value={query} onChange={e=>search(e.target.value)}/></label>
    <label>{t("纹理来源","Texture source")} {brush+1}
      <select value={patch.id} onChange={e=>edit({id:e.target.value,x:0,y:0})}>
        {options.filter(o=>o.id===patch.id||o.name.toLowerCase().includes(query.trim().toLowerCase())).map(o=><option key={o.id} value={o.id}>{o.name} · {o.width}×{o.height}</option>)}
      </select>
    </label>
    <div className="pf-texture-picker">
      <button type="button" aria-label={t("在原图取样","Sample texture")} onClick={event=>{
        const box=event.currentTarget.getBoundingClientRect();
        const x=event.detail?(event.clientX-box.left)/box.width:.5;
        const y=event.detail?(event.clientY-box.top)/box.height:.5;
        edit({x:Math.max(0,Math.min(active.width-size,Math.floor(x*active.width-size/2))),
          y:Math.max(0,Math.min(active.height-size,Math.floor(y*active.height-size/2)))});
      }}>
        <img src={media(project,active.file)} alt={active.name} width={active.width} height={active.height}/>
        <span style={{left:patch.x/active.width*100+"%",top:patch.y/active.height*100+"%",
          width:size/active.width*100+"%",height:size/active.height*100+"%"}}/>
      </button>
      <small>{t("点击原图取样，或输入左上角坐标。","Tap to sample or enter top-left coordinates.")}</small>
    </div>
    <div className="pf-grid-size">
      {(["x","y"] as const).map(axis=><label key={axis}>{t("裁剪 ","Crop ")+axis.toUpperCase()}
        <input type="number" min={0} max={(axis==="x"?active.width:active.height)-size} value={patch[axis]}
          onChange={e=>edit({[axis]:Number(e.target.value)})}/></label>)}
      <label>{t("地块尺寸","Tile px")}<input type="number" value={size||""} min={8} max={64} onChange={e=>resize(Number(e.target.value))}/></label>
      <label>{t("每边地块","Tiles per side")}<input type="number" value={count} min={1} max={32}
        onChange={e=>setCount(Math.min(32,Math.max(1,Math.floor(Number(e.target.value)))))}/></label>
    </div>
    {(!valid||!distinct)&&<p role="alert">{t("请选不同的纹理区域，裁剪范围不能超出原图。","Select distinct patches inside each source.")}</p>}
    </section><section><strong>{t("绘制地形过渡","Paint transitions")}</strong>
    <button type="button" disabled={!Object.keys(edited).length} onClick={()=>draw({})}>{t("重置角点","Reset corners")}</button>
    <p>{t("选择笔刷后点选角点，修改相邻地块的过渡。","Pick a brush and paint corners to change transitions.")}</p>
    <div className="pf-corners">
      <div style={{gridTemplateColumns:"repeat("+(count+1)+", 40px)"}}>
        {corners.map((row,y)=>row.map((i,x)=><button type="button" key={x+","+y} style={sample(textures[i]!)}
          aria-label={t("角点 ","Corner ")+x+","+y+" · "+(i+1)} onClick={()=>draw({...edited,[x+","+y]:brush})}>{i+1}</button>))}
      </div>
    </div>
    <div className="pf-grid-size">
      <label>{t("种子","Seed")}<input type="number" min={0} max={4294967295} value={value} onChange={e=>seed(Number(e.target.value))}/></label>
      <label>{t("旋转","Rotate")}<select value={rotation} onChange={e=>rotate(Number(e.target.value))}>
        {indices(4).map(n=><option key={n} value={n}>{n*90}°</option>)}</select></label>
    </div>
    <label>{t("边缘起伏","Roughness")} {Math.round(roughness*100)}%
      <input type="range" min="0" max=".24" step=".01" value={roughness} onChange={e=>roughen(Number(e.target.value))}/></label>
    <button type="button" className="primary" disabled={!valid||!distinct||!Number.isInteger(size)||size<8||size>64||
      value<0||value>4294967295||!Number.isInteger(value)}
      onClick={()=>run({tool:"terrain",settings:{size,seed:value,rotation,roughness,textures,corners}})}>
      {t("开始拼装","Queue terrain")} · {count*size}×{count*size} px</button>
    {failed&&<p role="alert">{t("提交失败，请检查纹理和裁剪范围。","Check textures and crop bounds.")}</p>}
    </section></div>
  </fieldset>
}

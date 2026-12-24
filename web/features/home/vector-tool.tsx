import {useState} from "react";
import Link from "next/link";
import type {Controls} from "./asset-tools";

type Point=[number,number];
type Shape={points:Point[];fill?:string;stroke?:string;weight:number;closed:boolean};
const coords=(points:Point[])=>points.map(p=>p.join(",")).join(" ");
const inRange=(v:number)=>Number.isInteger(v)&&v>=8&&v<=1024;

export function VectorTool({prompt:initial,t,busy,data,run,failed}:Controls){
  const [brief,setBrief]=useState<string>();
  const prompt=brief??initial;
  const [automatic,auto]=useState(data.agent);
  const [allow,authorize]=useState("");
  const [kind,choose]=useState<string>();
  const panel=kind?kind==="panel":/面板|九宫格|panel|nine.slice/i.test(prompt);
  const [w,setW]=useState<number>(),[h,setH]=useState<number>();
  const dimensions=prompt.match(/(\d+)\s*[xX×*]\s*(\d+)/);
  const width=w??Number(dimensions?.[1]??(panel?96:32));
  const height=h??Number(dimensions?.[2]??(panel?48:32));
  const [edges,adjust]=useState({left:4,right:4,top:4,bottom:4});
  const [titleHeight,setTitleHeight]=useState(0);
  const [paths,save]=useState<Shape[]>([]);
  const [points,draw]=useState<Point[]>([]);
  const [fill,paint]=useState(data.colors[1]??data.colors[0]!);
  const [stroke,outline]=useState(data.colors[0]!);
  const [weight,setWeight]=useState(1);
  const [x,setX]=useState(0),[y,setY]=useState(0);
  const size={width,height,...(panel?{nineSlice:edges,...(titleHeight?{titleHeight}:{})}:{})};
  const active:Shape={points,...(fill?{fill}:{}),...(stroke?{stroke}:{}),weight,closed:!!fill};
  const drawing=points.length?[...paths,active]:paths;
  const validSize=inRange(width)&&inRange(height)&&(!panel||(Object.values(edges).every(n=>Number.isInteger(n)&&n>=0)&&
    edges.left+edges.right<width&&edges.top+edges.bottom<height&&Number.isInteger(titleHeight)&&titleHeight>=0&&titleHeight<=Math.min(256,edges.top)));
  const validPath=Boolean(fill||stroke)&&points.length>=(fill?3:2)&&weight>=1&&weight<=32&&Number.isInteger(weight);
  const inside=drawing.every(p=>p.points.every(([u,v])=>u<=width&&v<=height));
  const ready=validSize&&inside&&drawing.length>0&&drawing.length<=128&&(!points.length||validPath);
  function point(u:number,v:number){
    if(points.length<128&&Number.isInteger(u)&&Number.isInteger(v)&&u>=0&&v>=0&&u<=width&&v<=height){
      draw([...points,[u,v]]);setX(u);setY(v);
    }
  }
  function undo(){
    if(points.length){draw(points.slice(0,-1));return}
    const last=paths.at(-1);
    if(last){save(paths.slice(0,-1));draw(last.points);outline(last.stroke??"");paint(last.fill??"");setWeight(last.weight)}
  }
  const signature=JSON.stringify({prompt,...size});
  const authorized=allow===signature;
  return <fieldset className="pf-terrain" disabled={busy} onChangeCapture={event=>{
    if(!(event.target instanceof HTMLInputElement && event.target.type==="checkbox"))authorize("");
  }}>
    <legend>{t("矢量源与 PNG 预览","Vector source and PNG preview")}</legend>
    <div className="pf-grid-size">
      <label>{t("类型","Type")}<select value={panel?"panel":"icon"} onChange={e=>choose(e.target.value)}>
        <option value="icon">{t("图标","Icon")}</option><option value="panel">{t("九宫格面板","Nine-slice panel")}</option>
      </select></label>
      <label>{t("绘制","Draw")}<select value={automatic?"agent":"manual"} onChange={e=>auto(e.target.value==="agent")}>
        <option value="manual">{t("手绘路径","Manual paths")}</option>
        <option value="agent">{t("Agent 绘制","Agent")}</option>
      </select></label>
      <label>{t("宽","Width")}<input type="number" min={8} max={1024} value={width||""} onChange={e=>setW(Number(e.target.value))}/></label>
      <label>{t("高","Height")}<input type="number" min={8} max={1024} value={height||""} onChange={e=>setH(Number(e.target.value))}/></label>
      {panel&&(["left","right","top","bottom"] as const).map((k,i)=><label key={k}>{t(["左边距","右边距","上边距","下边距"][i]!,k)}
        <input type="number" min={0} value={edges[k]} onChange={e=>adjust({...edges,[k]:Number(e.target.value)})}/></label>)}
      {panel&&<label>{t("标题高度","Title height")}<input type="number" min={0} max={Math.min(256,edges.top)} value={titleHeight} onChange={e=>setTitleHeight(Number(e.target.value))}/></label>}
    </div>
    {panel&&validSize&&<output>{t("正文区","Content")} {width-edges.left-edges.right} × {height-edges.top-edges.bottom} px · {t("标题占用上边距，0 表示无标题","Title fits inside the top inset. Set 0 for no title.")}</output>}
    {!validSize&&<p role="alert">{t("宽高为 8–1024，边距之间需留出中心，标题高度不能超过上边距或 256 px。","Use 8–1024 px and leave a center. Title must fit the top inset and be at most 256 px.")}</p>}
    {automatic?<>
      <label>{t("绘制描述","Drawing brief")}<textarea rows={3} placeholder={t("例如，一枚带金色镶边的蓝宝石图标","Describe your icon or panel")} value={prompt} onChange={e=>setBrief(e.target.value)}/></label>
      {!data.agent?<Link href="/settings">{t("先配置 Chat 模型或本地 Agent","Configure Chat or a local Agent")}</Link>:<>
        <p>{t("根据上方描述绘制原创路径，采用项目色板。","Use the brief above to draw paths with your project palette.")}</p>
        <label><input type="checkbox" checked={authorized} onChange={e=>authorize(e.target.checked?signature:"")}/>
          {t("授权 1 次 Agent 会话，可能含多次模型请求并产生费用。","Authorize one Agent session. Multiple billable requests may occur.")}</label>
        <button type="button" className="primary" disabled={!authorized||!prompt.trim()||prompt.length>4000||!validSize}
          onClick={()=>{authorize("");void run({tool:"vector",drawing:{...size,prompt}},1)}}>{t("开始绘制矢量图","Queue vector drawing")}</button>
      </>}
    </>:<>
      <p>{t("点击画布添加顶点，或输入坐标。新路径会叠在上一层。","Tap to place vertices or use coordinates. New paths sit on top.")}</p>
      {validSize&&<svg className="pf-vector-pad" role="img" aria-label={t("矢量画布","Vector canvas")}
        style={{width:Math.min(360,300*width/height)+"px"}} viewBox={"0 0 "+width+" "+height}
        onClick={e=>{
          const box=e.currentTarget.getBoundingClientRect();
          point(Math.round((e.clientX-box.left)*width/box.width),Math.round((e.clientY-box.top)*height/box.height));
        }}>
        {drawing.map((p,i)=><polyline key={i} strokeLinejoin="round" stroke={p.stroke??"none"} strokeWidth={p.weight}
          points={coords(p.closed?[...p.points,p.points[0]!]:p.points)} fill={p.fill??"none"}/>)}
        {panel&&<rect x={edges.left} y={edges.top} width={width-edges.left-edges.right} height={height-edges.top-edges.bottom}
          fill="none" stroke="#7df4e8" strokeDasharray="4 4" vectorEffect="non-scaling-stroke"/>}
        {points.map(([u,v],i)=><circle key={i} cx={u} cy={v} r={Math.max(width,height)/95} fill="white" stroke="#102335" vectorEffect="non-scaling-stroke"/>)}
      </svg>}
      <div className="pf-grid-size">
        <label>X<input type="number" min={0} max={width} value={x} onChange={e=>setX(Number(e.target.value))}/></label>
        <label>Y<input type="number" min={0} max={height} value={y} onChange={e=>setY(Number(e.target.value))}/></label>
        {[fill,stroke].map((v,i)=><label key={i}>{i?t("描边","Stroke"):t("填色","Fill")}
          <select value={v} style={{borderLeft:"8px solid "+(v||"transparent")}} onChange={e=>(i?outline:paint)(e.target.value)}>
            <option value="">{t("无","None")}</option>{data.colors.map((c,j)=><option value={c} key={j}>{c}</option>)}
          </select></label>)}
        <label>{t("线宽","Weight")}<input type="number" min={1} max={32} value={weight} onChange={e=>setWeight(Number(e.target.value))}/></label>
        <button type="button" onClick={()=>point(x,y)}>{t("添加顶点","Add point")} · {points.length}</button>
      </div>
      <div className="pf-tool-options">
        <button type="button" disabled={!drawing.length} onClick={undo}>{t("撤销","Undo")}</button>
        <button type="button" disabled={!ready||!points.length||paths.length>=127} onClick={()=>{save(drawing);draw([])}}>{t("新建路径","New path")}</button>
        <span>{drawing.length} / 128</span>
      </div>
      {validSize&&!inside&&<p role="alert">{t("部分顶点超出画布，请恢复尺寸或撤销越界的路径。","Some points are outside the canvas. Restore the size or undo the affected paths.")}</p>}
      {points.length>0&&!validPath&&<p>{t("填色需至少三个点，线条需至少两个点。","Fills need three points. Lines need two.")}</p>}
      <button type="button" className="primary" disabled={!ready} onClick={()=>run({tool:"vector",drawing:{...size,paths:drawing}})}>
        {t("开始渲染 · 本地处理","Queue rendering · Local")}</button>
    </>}
    {failed&&<p role="alert">{t("未能提交，请检查色板、路径或模型配置。","Check palette, geometry or model settings.")}</p>}
  </fieldset>
}

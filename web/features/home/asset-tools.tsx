import { translator, type Locale, uiText } from "../../shared/i18n/locale";
import {WorkspaceIcon as Icon} from "../../shared/ui/workspace-icon";
import Link from "next/link";
import {useEffect,useRef,useState} from "react";
import dynamic from "next/dynamic";
import {post} from "../../shared/api-client";
import {useRemote} from "../project-workspace/workspace-ui";
import {media} from "../project-workspace/project-shell";
import type {ProjectSummary} from "../projects/project-session";

const VectorTool = dynamic(() => import("./vector-tool").then(m => m.VectorTool));
const TerrainTool = dynamic(() => import("./terrain-tool").then(m => m.TerrainTool));

export const modes={vector:["矢量绘制","Vector art"],terrain:["地形拼装","Terrain"],convert:["像素化","Pixel conversion"],repair:["视觉评审","Visual review"]} as const;
export type Mode=keyof typeof modes;

export function detectMode(prompt:string):Mode|undefined{
  if(/矢量(?:图|绘|面板|素材|按钮)|九宫格面板|svg(?:图标|面板)|\bsvg\b|(?:绘制|制作|生成)\s*svg|vector (?:art|icon|panel)|nine[- ]slice/i.test(prompt))return "vector";
  if(/程序化地形|拼装地形|地形拼装|过渡地块|地形过渡|自动地块|terrain (?:tiles?|generation|map)|autotil/i.test(prompt))return "terrain";
  if(/像素化|转(?:为|成)?像素(?:画|图|风格)|pixelat(?:e|ion)|convert.+to pixel/i.test(prompt))return "convert";
  if(/视觉评审|评审(?:一下)?(?:现有|已生成|这个|素材)|修复(?:已有|现有|这个|已生成).*?(?:图|素材|道具)|visual review|repair (?:my|this|existing)/i.test(prompt))return "repair";
}
type Source={engine?:string;name:string;id:string;file:string;width:number;height:number;repair:boolean};
type Sources={agent:boolean;strict:boolean;colors:string[];alpha:string;reviewer:boolean;sources:Source[]};
type Plan={input:unknown;digest:string;budget:number;version:string};
type Candidate={native?:string;previous?:string;assetId:string;revisionId:string;fileId:string};
type Result={comparison?:string;key?:string;kept?:boolean;candidate?:Candidate};
type Job={state:string;result?:Result;actions?:{canCancel:boolean}};
const memory="pf:home-task:1";
type Ticket={id:string;project:string;mode:Mode;approved?:boolean;saved?:Candidate};
export function resumeTask():Ticket|undefined{
  try{
    const v=JSON.parse(sessionStorage.getItem(memory)??"null");
    if(v&&Object.hasOwn(modes,v.mode)&&[v.id,v.project].every(x=>typeof x==="string"&&/^[\w:-]+$/.test(x)))return v;
  }catch{}
}
function remember(v?:Ticket){
  try{if(v)sessionStorage.setItem(memory,JSON.stringify(v));else sessionStorage.removeItem(memory)}catch{}
}
const order:Mode[]=["repair","convert","terrain","vector"];
const icons={repair:"scan",convert:"grid",terrain:"map",vector:"edit"} as const;
type Tickets=Partial<Record<Mode,Ticket>>;
function restore():Tickets{
  try{
    const old=resumeTask();
    const saved=JSON.parse(sessionStorage.getItem(memory+":tools")??"{}");
    return Object.fromEntries(order.flatMap(m=>{
      const v=saved?.[m]??(old?.mode===m?old:null);
      return v?.mode===m&&[v.id,v.project].every(k=>typeof k==="string"&&/^[\w:-]+$/.test(k))?[[m,v]]:[];
    }));
  }catch{return {}}
}
export function ToolShelf({prompt,mode,suggested,choose,projects,locale,disabled}:{
  prompt:string;mode?:Mode;suggested?:Mode;choose:(m?:Mode)=>void;projects:ProjectSummary[];locale: Locale;disabled:boolean
}){
  const dialog=useRef<HTMLDialogElement>(null);
  const [selected,select]=useState("");
  const [tickets,setTickets]=useState<Tickets>({});
  const active=useRef(mode);
  const latest=useRef<Tickets>({});
  const [visited,visit]=useState<Mode[]>([]);
  const [created,add]=useState<{id:string;name:string}>();
  const [newFailed,showFailure]=useState(false);
  const [busy,setBusy]=useState(false);
  const t = translator(locale);
  const items=created?[created,...projects]:projects;
  const current=tickets[mode??"repair"];
  const project=selected||items[0]?.id;
  const title=(key:Mode)=>uiText(locale, modes[key][0], modes[key][1]);
  useEffect(()=>{
    const saved=restore();
    latest.current=saved;setTickets(saved);
    const prior=resumeTask();
    if(prior&&saved[prior.mode])choose(prior.mode);
  },[choose]);
  useEffect(()=>{
    active.current=mode;
    if(mode)remember(latest.current[mode]);
    const node=dialog.current!;
    if(mode){
      visit(old=>old.includes(mode)?old:[...old,mode]);
      if(!node.open)node.showModal();
      node.scrollTop=0;
      node.querySelector<HTMLElement>(".pf-tool-main")?.scrollTo(0,0);
    }else if(node.open)node.close();
  },[mode]);
  function change(m:Mode,v?:Ticket){
    const next={...latest.current,[m]:v};
    latest.current=next;
    setTickets(next);
    try{sessionStorage.setItem(memory+":tools",JSON.stringify(next))}catch{}
    if(active.current===m)remember(v);
  }
  function close(){active.current=undefined;remember();choose()}
  async function createProject(){
    setBusy(true);
    try{
      const {project}=await post<{project:{id:string;name:string}}>("/api/v1/projects",{name:uiText(locale, "矢量素材", "Vector assets")});
      add(project);select(project.id);
    }catch{showFailure(true)}finally{setBusy(false)}
  }
  const tab=(m:Mode,inside=false)=><button type="button" key={m} data-tool={m}
    aria-pressed={inside?mode===m:undefined} data-suggested={!inside&&m===suggested||undefined}
    disabled={disabled||busy} onClick={()=>{remember(tickets[m]);choose(m)}}>
    <Icon name={icons[m]}/>{!inside && m === "convert" ? t("像素化", "Pixelate") : title(m)}
    {tickets[m]&&<span className="pf-task-dot" aria-label={t("有任务","Task available")}/>}
  </button>;
  return <>
    <div className="pf-tool-launch" role="group" aria-label={t("素材工具","Asset tools")}>
      {order.map(m=>tab(m))}
    </div>
    <dialog ref={dialog} className="pf-tools" aria-label={t("素材工具","Asset tools")} onCancel={e=>{e.preventDefault();close()}}
      onClick={e=>{if(e.target===dialog.current)close()}}>
      <div className="pf-tool-window">
        <header className="pf-studio-top">
          <div className="pf-studio-title"><Icon name="layers"/>{t("素材工具","Asset tools")}</div>
          <button className="pf-studio-close" type="button" aria-label={t("关闭工具","Close tools")} onClick={close}><Icon name="close"/></button>
        </header>
        <div className="pf-tool-switch" role="group" aria-label={t("切换工具","Switch tools")}>{order.map(m=>tab(m,true))}</div>
        <div className="pf-tool-main">
          <div className="pf-project-row">
            <Icon name="folder"/>
            {current?<strong>{items.find(i=>i.id===current.project)?.name??t("当前项目","Current project")}</strong>:
              <label>{t("项目","Project")}
                <select value={project??""} disabled={busy} onChange={e=>select(e.target.value)}>
                  {items.map(p=><option value={p.id} key={p.id}>{p.name}</option>)}
                </select>
              </label>}
          </div>
          {visited.map(m=><div key={m} hidden={m!==mode} className="pf-tool-body">
            <div hidden={!!tickets[m]} className="pf-tool-edit">
              {project?<Setup prompt={prompt} key={m+project} project={project} mode={m} update={v=>change(m,v)} t={t} busy={busy} lock={setBusy}/>:
                m==="vector"?<><button type="button" onClick={createProject} disabled={busy}>{t("创建矢量素材项目","Create vector project")}</button>
                {newFailed&&<p role="alert">{t("创建失败","Creation failed")}</p>}</>:
                <p>{t("请先创建项目并批准素材。","Create a project and approve an asset first.")}</p>}
            </div>
            {tickets[m]&&<Progress ticket={tickets[m]!} key={tickets[m]!.id} update={v=>change(m,v)} t={t} close={close}/>}
          </div>)}
        </div>
      </div>
    </dialog>
  </>
}
function Picker({list,source,project,pick,busy,t,children}:{
  list:Source[];source:Source;project:string;pick:(id:string)=>void;busy:boolean;t:Panel["t"];children:React.ReactNode
}){
  const [query,search]=useState("");
  const [limit,more]=useState(24);
  const matches=list.filter(s=>s.name.toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="pf-source-layout">
    <section className="pf-asset-browser">
      <label><Icon name="search"/><input type="search" placeholder={t("搜索素材名称","Search assets")} aria-label={t("搜索素材名称","Search assets")} value={query}
        onChange={e=>{search(e.target.value);more(24)}}/><small>{matches.length} / {list.length}</small></label>
      <div className="pf-thumbs" key={query}>
        {matches.slice(0,limit).map(s=><button type="button" key={s.id} title={s.name} disabled={busy}
          aria-pressed={source.id===s.id} onClick={()=>pick(s.id)}>
          <img alt="" loading="lazy" src={media(project,s.file)}/><span>{s.name}</span></button>)}
        {!matches.length&&<p>{t("没有匹配的素材，试试更短的关键词。","No matches. Try a shorter name.")}</p>}
        {matches.length>limit&&<button type="button" onClick={()=>more(limit+24)}>{t("显示更多","Show more")}</button>}
      </div>
    </section>
    <section className="pf-inspect">
      <div className="pf-tool-sample"><img alt={source.name} src={media(project,source.file)}/></div>
      <div aria-live="polite"><strong>{source.name}</strong><small>{source.width} × {source.height} px　{source.engine}</small></div>
      {children}
    </section>
  </div>
}
type Panel={t:(cn:string,en:string)=>string;update:(v?:Ticket)=>void};
function Setup({prompt,project,mode,t,update,busy,lock}:Panel&{prompt:string;project:string;mode:Mode;busy:boolean;lock:(v:boolean)=>void}){
  const base="/api/v1/projects/"+project+"/generation/tool-";
  const {data,error}=useRemote<Sources>(base+"sources");
  const [selected,select]=useState("");
  const [failed,fail]=useState(false);
  const [checked,check]=useState(false);
  const submission=useRef<{digest:string;key:string}|undefined>(undefined);
  const list=data?.sources.filter(s=>s.repair)??[];
  const source=list.find(s=>s.id===selected)??list[0];
  async function run(input:unknown,authorized=mode==="repair"?1:0){
    if(busy)return;
    lock(true);fail(false);
    try{
      const plan=await post<Plan>(base+"plans",input);
      if(plan.budget!==authorized)throw Error();
      if(submission.current?.digest!==plan.digest)submission.current={digest:plan.digest,key:crypto.randomUUID()};
      const {jobId}=await post<{jobId:string}>(base+"runs",{input:plan.input,digest:plan.digest,budget:plan.budget},submission.current.key);
      submission.current=undefined;check(false);update({project,id:jobId,mode});
    }catch{fail(true)}finally{lock(false)}
  }
  if(!data)return <p role="status">{error?t("无法加载项目","Project unavailable"):t("读取素材…","Loading assets…")}</p>;
  const props={prompt,project,t,busy,data,run,failed};
  if(mode==="vector")return <VectorTool {...props}/>;
  if(mode==="terrain")return <TerrainTool {...props}/>;
  if(mode==="convert")return <GridTool {...props}/>;
  if(!data.reviewer)return <p>{t("本地评审尚未启用。请在服务环境中设置以下两项并重启。","Enable review in the local server environment and restart.")}<br/>
    <code>PIXELFORGE_VISUAL_REVIEW_ENGINES=pixelbolt,aseprite</code><br/><code>PIXELFORGE_VISUAL_REVIEW_CODEX_PATH=codex</code></p>;
  if(!source)return <p>{t("需要已批准、无后继修订且无外部参考的 PixelBolt 或 Aseprite 静态道具。","Approve a standalone PixelBolt or Aseprite prop without external references or successors.")}</p>;
  return <Picker list={list} source={source} project={project} busy={busy} t={t} pick={id=>{select(id);check(false)}}>
    <p>{t("检查轮廓与配色。修复后可对比原图，批准后才会替换。","Review shape and color. Compare before approving changes.")}</p>
    <label><input type="checkbox" checked={checked} disabled={busy} onChange={e=>check(e.target.checked)}/>
      {t("同意发送渲染图和绘图配方，调用 1 次 Codex 评审，可能产生费用。","Send the render and drawing recipe for one potentially billable Codex review.")}</label>
    <button className="primary" type="button" disabled={busy||!checked} onClick={()=>{if(checked)void run({tool:mode,revision:source.id})}}>{t("开始评审","Queue review")}</button>
    {failed&&<p role="alert">{t("未能提交，请检查素材版本与本地配置。","Check source revision and configuration.")}</p>}
  </Picker>}
const pollJob=(v?:{job:Job})=>v&&["running","queued"].includes(v.job.state)?1200:0;
function Progress({ticket,t,update,close}:Panel&{ticket:Ticket;close:()=>void}){
  const {project,id}=ticket;
  const base="/api/v1/projects/"+project;
  const [attempt,reload]=useState(0);
  const [busy,lock]=useState(false);
  const [failed,fail]=useState(false);
  const {data,error}=useRemote<{job:Job}>(base+"/jobs/"+id,attempt,pollJob);
  const job=data?.job,result=job?.result;
  const candidate=ticket.saved??result?.candidate;
  async function act(save:boolean){
    lock(true);fail(false);
    try{
      if(save)update({...ticket,saved:await post<Candidate>(base+"/generation/tool-save",{jobId:id,key:result!.key})});
      else{await post(base+"/jobs/"+id+"/cancel",{});reload(n=>n+1)}
    }catch{fail(true)}finally{lock(false)}
  }
  async function approve(){
    if(!candidate||busy)return;
    lock(true);fail(false);
    try{
      await post(base+"/assets/"+candidate.assetId+"/reviews",{decision:"approve",revisionId:candidate.revisionId,
        expectedActiveRevisionId:candidate.previous??null});
      update({...ticket,approved:true});
    }catch{fail(true)}finally{lock(false)}
  }
  const labels:Record<string,string>={queued:t("正在排队","Queued"),running:t("处理中…","Running…"),
    succeeded:t("处理完成","Complete"),failed:t("任务失败，请检查配置与输入。","Failed. Check setup and inputs."),
    cancelled:t("已取消","Cancelled"),needs_attention:t("请在任务中心检查调用状态，避免重复计费。","Check task status before retrying.")};
  const pending=!job||["queued","running"].includes(job.state);
  return <section className="pf-result">
    <p role="status">{error?t("连接中断","Disconnected"):job?labels[job.state]:t("读取进度…","Loading…")}</p>
    {error&&<button type="button" onClick={()=>reload(n=>n+1)}>{t("重新连接","Reconnect")}</button>}
    {job?.actions?.canCancel&&<button type="button" disabled={busy} onClick={()=>act(false)}>{t("取消任务","Cancel task")}</button>}
    {result?.kept&&<p>{t("未发现可验证的改进，已保留原图。","No verified improvement. Original retained.")}</p>}
    {result?.comparison&&!candidate&&<>
      <div className="pf-grid-size">{[t("原图","Original"),t("修复预览","Repair preview")].map((label,i)=>
        <div key={label}><img style={{width:"100%",aspectRatio:"1",objectFit:"cover",objectPosition:i?"bottom":"top"}} src={"data:image/png;base64,"+result.comparison} alt={label}/><strong>{label}</strong></div>)}</div>
      <p>{t("保存候选无需再次调用模型。批准前原图保持不变。","Saving requires no further calls. The original stays active until approval.")}</p>
      <button className="primary" type="button" disabled={busy} onClick={()=>act(true)}>{t("保存候选","Save candidate")}</button>
    </>}
    {candidate&&<><img className="pf-tool-result" src={media(project,candidate.fileId)} alt={t("候选预览","Candidate preview")}/>
      {ticket.approved?<div className="pf-tool-options">
        <a download href={media(project,candidate.fileId)+"/download?format=png"}>{t("下载 PNG","Download PNG")}</a>
        {candidate.native&&<a download href={media(project,candidate.native)+"/download?format=aseprite"}>{t("下载 Aseprite 源文件","Download Aseprite source")}</a>}
        {ticket.mode==="vector"&&<a download href={media(project,candidate.fileId)+"/download?format=svg"}>{t("下载可编辑 SVG","Download editable SVG")}</a>}
      </div>:<button className="primary" type="button" disabled={busy} onClick={approve}>
        {candidate.previous?t("批准并设为当前版","Approve and make current"):t("批准候选并开放下载","Approve for download")}</button>}
      <Link href={"/library?"+new URLSearchParams({project,asset:candidate.assetId,revision:candidate.revisionId})}>{t("在资产库查看候选","View candidate in library")}</Link></>}
    {failed&&<p role="alert">{t("操作失败，请核对任务和当前修订。","Check the job and current revision.")}</p>}
    {pending&&!error?<><p>{t("关掉窗口后任务会继续。点击首页带亮点的工具即可查看结果。","Processing continues in the background. Reopen the marked tool for results.")}</p>
      <button type="button" onClick={close}>{t("后台运行","Run in background")}</button></>:
      <button type="button" disabled={busy} onClick={()=>update()}>{t("返回编辑","Back to editing")}</button>}
  </section>
}

export type Controls={prompt:string;project:string;t:Panel["t"];busy:boolean;data:Sources;run:(input:unknown,authorized?:number)=>Promise<void>;failed:boolean};
function GridTool({prompt,project,t,busy,data,run,failed}:Controls){
  const [id,select]=useState("");
  const [custom,set]=useState<[number,number]>();
  const [ratio,keep]=useState(true);
  const [dither,toggle]=useState(false);
  const options=data.sources.filter(s=>s.width>=2&&s.height>=2);
  const source=options.find(s=>s.id===id)??options.find(s=>prompt.includes(s.name))??options[0];
  if(!source)return <p>{t("请先在项目中批准一张 PNG。","Approve a PNG in this project first.")}</p>;
  const {width:w,height:h}=source;
  const grid=prompt.match(/(\d{1,4})\s*[xX×*]\s*(\d{1,4})/);
  const scale=Math.min(.5,512/w,512/h);
  const [width,height]=custom??(grid?[Number(grid[1]),Number(grid[2])]:[Math.max(2,Math.round(w*scale)),Math.max(2,Math.round(h*scale))]);
  const valid=Number.isInteger(width)&&Number.isInteger(height)&&width>=2&&height>=2&&width<=Math.min(512,w)&&height<=Math.min(512,h);
  return <Picker list={options} source={source} project={project} busy={busy} t={t} pick={id=>{select(id);set(undefined)}}>
    <div className="pf-grid-size">
        <label>{t("宽","Width")}<input type="number" min={2} max={Math.min(512,w)} value={width||""} disabled={busy}
          onChange={e=>{const n=Number(e.target.value);set([n,ratio?Math.round(n*h/w):height])}}/></label>
        <label>{t("高","Height")}<input type="number" min={2} max={Math.min(512,h)} value={height||""} disabled={busy}
          onChange={e=>{const n=Number(e.target.value);set([ratio?Math.round(n*w/h):width,n])}}/></label>
      </div>
    <div className="pf-tool-options">
      <label><input type="checkbox" checked={ratio} disabled={busy} onChange={e=>{keep(e.target.checked);if(e.target.checked)set([width,Math.round(width*h/w)])}}/>{t("保持比例","Lock ratio")}</label>
      <label><input type="checkbox" checked={dither} disabled={busy} onChange={e=>toggle(e.target.checked)}/>{t("有序抖动","Ordered dithering")}</label>
    </div>
    <div className="pf-tool-options">{data.colors.length}{t(" 色"," colors")} · {data.alpha==="partial"?t("半透明","Partial alpha"):t("二值透明","Binary alpha")}
      <div className="pf-tool-palette">{data.colors.slice(0,16).map((c,i)=><span key={i} style={{backgroundColor:c}} title={c}/>)}</div>
    </div>
    {!valid&&<p role="alert">{t("尺寸须为 2–512 的整数且不超过原图。","Enter 2–512 whole pixels within source dimensions.")}</p>}
    <button className="primary" type="button" disabled={!valid||busy} onClick={()=>run({tool:"convert",revision:source.id,width,height,dither})}>
      {t("开始像素化 · 本地处理","Queue conversion · Local")}</button>
    {failed&&<p role="alert">{t("提交失败，请重新核对素材和网格。","Check the source and grid.")}</p>}
  </Picker>}

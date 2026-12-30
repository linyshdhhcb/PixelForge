import {useEffect,useId,useRef,useState} from "react";
import {api,post} from "../../../../shared/api-client";
import {WorkspaceIcon as Icon} from "../../../../shared/ui/workspace-icon";
import {useProjectWorkspace,media} from "../../project-shell";
import type {Artifact} from "./sheet";

type Selection={raw:string;palette:string[];height:number;map:number[]};
type Preview={canAdopt?:boolean;proof:string;changed:number;preview:string};
function suggest(palette:string[],warm:boolean){
 const values=palette.map((hex,i)=>{
   const [r,g,b]=[1,3,5].map(n=>parseInt(hex.slice(n,n+2),16)) as [number,number,number];
   return {index:i+1,temperature:r-Math.max(g,b),light:r+g+b};
 });
 const targets=values.filter(c=>warm?c.temperature>22:c.temperature< -22).sort((a,b)=>a.light-b.light);
 const sources=values.filter(c=>warm?c.temperature< -22:c.temperature>22).sort((a,b)=>a.light-b.light);
 return values.map(c=>{
   const i=sources.indexOf(c);
   return i===-1?0:targets[Math.round((i+1)*targets.length/sources.length)-1]?.index??0;
 });
}
export type VoxelAction = "slices" | "mirror" | "ice" | "amber";
export function VoxelEdit({a,action,instruction,close,done}:{a:Artifact;action:VoxelAction;instruction?:string;close:()=>void;done:(id:string)=>void}){
 const {projectId,t,base}=useProjectWorkspace();
 const dialog=useRef<HTMLDialogElement>(null);
 const confirm=useRef<HTMLDialogElement>(null);
 const titleId=useId(),descriptionId=useId();
 const [options,load]=useState<Selection>();
 const [range,setRange]=useState([1,1]);
 const [preview,show]=useState<Preview>();
 const [message,say]=useState("");
 const [angle,turn]=useState(1);
 const [busy,lock]=useState(false);
 const slice=action==="slices";
 const grid=useRef<HTMLCanvasElement>(null);
 const [layer,choose]=useState(1),[ink,paint]=useState(1);
 const [cells,patch]=useState(new Map<number,number>());
 const previous=useRef<[number,number]|undefined>(undefined);
 const dragging=useRef<number|undefined>(undefined);
 useEffect(()=>{
   if(!slice||!options)return;
   const ctx=grid.current?.getContext("2d");
   if(!ctx)return;
   ctx.clearRect(0,0,32,32);
   for(let i=0;i<1024;i++){
     const index=cells.get(i)??options.raw.charCodeAt((layer-1)*1024+i);
     if(!index)continue;
     ctx.fillStyle=options.palette[index-1]!;
     ctx.fillRect(i%32,i>>5,1,1);
   }
 },[slice,options,layer,cells]);
 function draw(e:React.PointerEvent<HTMLCanvasElement>){
   if(!options||busy||dragging.current!==e.pointerId)return;
   const box=e.currentTarget.getBoundingClientRect();
   const x=Math.floor((e.clientX-box.left)*32/box.width),y=Math.floor((e.clientY-box.top)*32/box.height);
   if(x<0||x>=32||y<0||y>=32){previous.current=undefined;return}
   const [sx,sy]=previous.current??[x,y];
   previous.current=[x,y];
   const steps=Math.max(1,Math.abs(sx-x),Math.abs(sy-y));
   show(undefined);say("");
   patch(prev=>{
     const next=new Map(prev);
     for(let n=1;n<=steps;n++){
       const i=Math.round(sx+(x-sx)*n/steps)+32*Math.round(sy+(y-sy)*n/steps);
       if(ink===options.raw.charCodeAt((layer-1)*1024+i))next.delete(i);
       else next.set(i,ink);
     }
     return next;
   });
 }
 const mirror=action==="mirror";
 // Compare against the initial suggestion, not an empty map. Opening a preset
 // or returning each painted cell to its original value is not an edit.
 const initialMap=options&&!slice&&!mirror?suggest(options.palette,action!=="ice"):[];
 const dirty=slice?cells.size>0:!!options&&!mirror&&(
   range[0]!==1||range[1]!==options.height||options.map.some((value,i)=>value!==initialMap[i])
 );
 useEffect(()=>{
   if(!dirty)return;
   function beforeUnload(event:BeforeUnloadEvent){event.preventDefault();event.returnValue=true}
   window.addEventListener("beforeunload",beforeUnload);
   return ()=>window.removeEventListener("beforeunload",beforeUnload);
 },[dirty]);
 function requestClose(){
   if(busy)return;
   if(!dirty)return close();
   dragging.current=undefined;
   if(confirm.current&&!confirm.current.open){
     confirm.current.showModal();
     confirm.current.querySelector("button")?.focus({preventScroll:true});
   }
 }
 const path=base+"/assets/"+a.assetId;
 useEffect(()=>{
   const ctrl=new AbortController();
   const node=dialog.current!;
   node.showModal();
   const file=a.modelFiles?.find(f=>f.format==="voxel-recipe");
   async function read(){
     if(!file)throw Error();
     const data=await api<{version:string;palette:string[];slices:string}>(media(projectId,file.fileId)+"/download?format=json",{signal:ctrl.signal});
     if(data.version!=="voxel-recipe/3")throw Error();
     const height=atob(data.slices).length/1024;
     if(!Number.isInteger(height)||height<1||!data.palette.length)throw Error();
     load({raw:atob(data.slices),height,palette:data.palette,map:suggest(data.palette,action!=="ice")});
     setRange([1,height]);
   }
   read().catch(()=>{if(!ctrl.signal.aborted)say(t("缺少可重放切片，此版本只读","No editable slices"))});
   return ()=>{ctrl.abort();node.close()};
 },[a.revisionId,action]);
 const map=options?.map.flatMap((to,i)=>to?[[i+1,to]]:[]);
 async function submit(){
   if(busy)return;
   lock(true);say("");
   try{
     const result=await post<Preview|{id:string}>(path+"/voxel-edits",{
       sourceRevisionId:a.revisionId,proof:preview?.proof,
       operation:slice?{kind:"slice",layer,cells:Array.from(cells)}:mirror?{kind:"mirror"}:{kind:"color",map,layers:range}
     });
     if("id" in result){
       await post(path+"/reviews",{revisionId:result.id,expectedActiveRevisionId:a.revisionId,decision:"approve"});
       done(result.id);
     }else show(result);
   }catch{say(t("未能完成，请核对有效版本、选区和颜色变化。","Check the active revision and color selection."))}
   finally{lock(false)}
 }
 return <><dialog ref={dialog} className="ws-model ws-change" aria-labelledby={titleId}
 onKeyDown={e=>e.stopPropagation()} onCancel={e=>{e.preventDefault();e.stopPropagation();requestClose()}}>
 <div className="row"><b id={titleId}>{slice?t("体素切片","Voxel slices"):mirror?t("水平镜像","Mirror"):t("选择体素颜色与高度","Select colors and layers")}</b><i/>
 <button type="button" aria-label={t("关闭","Close")} disabled={busy} onClick={requestClose}><Icon name="close"/></button></div>
 {!slice&&<p>{instruction}</p>}
 {options&&slice&&<fieldset disabled={busy} className="vx-edit">
 <div className="row"><label>{t("切片层","Layer")} <select disabled={!!cells.size} value={layer} onChange={e=>{choose(+e.target.value);show(undefined);say("")}}>
 {Array.from({length:options.height},(_,i)=><option key={i} value={i+1}>{i+1} / {options.height}</option>)}</select></label>
 <button onClick={()=>{patch(new Map());show(undefined);say("")}} disabled={!cells.size}>{t("重置本层","Reset layer")}</button></div>
 <canvas ref={grid} width={32} height={32} aria-label={t("切片画板","Slice editor")}
 onPointerDown={e=>{if(busy||!e.isPrimary||e.button!==0)return;e.currentTarget.setPointerCapture(e.pointerId);previous.current=undefined;dragging.current=e.pointerId;draw(e)}}
 onPointerMove={draw} onPointerUp={draw} onLostPointerCapture={()=>{dragging.current=undefined}}/>
 <div className="vx-palette">{options.palette.map((hex,i)=><button key={i} title={hex} aria-label={hex} aria-pressed={ink===i+1} style={{background:hex}} onClick={()=>paint(i+1)}/>)}
 <button aria-pressed={ink===0} onClick={()=>paint(0)}>{t("擦除","Erase")}</button></div>
 <small>{cells.size?t("请采用或重置本层后换层","Approve or reset to switch layers"):t("选色后在格子上绘制，底层为第 1 层","Paint on the grid. Layer 1 is the base.")}</small>
 </fieldset>}
 {options&&!mirror&&!slice&&<fieldset disabled={busy} style={{border:0,padding:0}}>
 <small>{t("按已有调色板建议，不自动识别部件。请检查所有同色区域。","Palette suggestion only. Check all regions sharing these colors.")}</small>
 <div className="row" style={{flexWrap:"wrap"}}>{options.palette.map((hex,i)=>
 <label key={hex} className="row" style={{margin:"4px 0"}}><span style={{background:hex,width:18,height:18,borderRadius:4}} title={hex}/>
 <select aria-label={hex} value={options.map[i]} onChange={e=>{show(undefined);load({...options,map:options.map.map((v,j)=>i===j?+e.target.value:v)})}}>
 <option value={0}>{t("保留","Keep")}</option>{options.palette.map((color,j)=><option value={j+1} key={color}>{color}</option>)}</select></label>)}</div>
 <div className="row">{[t("起始层","First layer"),t("结束层","Last layer")].map((text,i)=><label key={text}>{text}
 <input style={{width:68}} type="number" min={1} max={options.height} value={range[i]} onChange={e=>{show(undefined);setRange(range.map((v,j)=>i===j?+e.target.value:v))}}/></label>)}</div></fieldset>}
 {preview&&<><p>{t("预览 · 变化位置数 ","Changed positions ")}{preview.changed}</p><div className="ws-result"><img alt={t("修改预览","Edited preview")+" "+angle*45+"°"} style={{transform:"translateX("+(-angle*12.5)+"%)"}} src={"data:image/png;base64,"+preview.preview}/></div>
 <div className="row ws-angles">{Array.from({length:8},(_,i)=><button key={i} aria-pressed={angle===i} className={angle===i?"active":""} onClick={()=>turn(i)}>{i*45}°</button>)}</div></>}
 {message&&<p role="alert">{message}</p>}
 <button className="ws-primary full" disabled={!options||busy||(slice?!cells.size:!mirror&&!map?.length)||!!preview&&!preview.canAdopt} onClick={submit}>{busy?t("正在重建…","Rebuilding…"):preview&&!preview.canAdopt?t("当前交付规则仅支持预览","Preview only under current delivery rules"):preview?t("确认采用新版本","Approve new revision"):t("预览修改","Preview edit")}</button>
 </dialog>
 <dialog ref={confirm} className="vx-discard" role="alertdialog" aria-labelledby={titleId+"-discard"} aria-describedby={descriptionId}
   onKeyDown={e=>e.stopPropagation()} onCancel={e=>{e.preventDefault();e.stopPropagation();e.currentTarget.close()}}>
   <b id={titleId+"-discard"}>{t("放弃这次修改？","Discard these changes?")}</b>
   <p id={descriptionId}>{t("关闭后，尚未采用的模型修改将丢失。","Closing now will discard unapproved edits to this model.")}</p>
   <div className="row" style={{flexWrap:"wrap"}}>
    <button type="button" className="ws-primary" onClick={()=>confirm.current?.close()}>{t("继续编辑","Keep editing")}</button>
    <button type="button" className="tile" onClick={()=>{confirm.current?.close();close()}}>{t("放弃修改","Discard changes")}</button>
   </div>
 </dialog></>
}

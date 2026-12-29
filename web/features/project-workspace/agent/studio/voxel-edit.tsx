import {useEffect,useRef,useState} from "react";
import {api,post} from "../../../../shared/api-client";
import {useProjectWorkspace,media} from "../../project-shell";
import type {Artifact} from "./sheet";

type Selection={palette:string[];height:number;map:number[]};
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
export function VoxelEdit({a,instruction,close,done}:{a:Artifact;instruction:string;close:()=>void;done:(id:string)=>void}){
 const {projectId,t,base}=useProjectWorkspace();
 const dialog=useRef<HTMLDialogElement>(null);
 const [options,load]=useState<Selection>();
 const [range,setRange]=useState([1,1]);
 const [preview,show]=useState<Preview>();
 const [message,say]=useState("");
 const [angle,turn]=useState(1);
 const [busy,lock]=useState(false);
 const mirror=/镜像|flip/i.test(instruction);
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
     load({height,palette:data.palette,map:suggest(data.palette,!/蓝|ice/i.test(instruction))});
     setRange([1,height]);
   }
   read().catch(()=>{if(!ctrl.signal.aborted)say(t("缺少可重放切片，此版本只读","No editable slices"))});
   return ()=>{ctrl.abort();node.close()};
 },[a.revisionId]);
 const map=options?.map.flatMap((to,i)=>to?[[i+1,to]]:[]);
 async function submit(){
   if(busy)return;
   lock(true);say("");
   try{
     const result=await post<Preview|{id:string}>(path+"/voxel-edits",{
       sourceRevisionId:a.revisionId,proof:preview?.proof,
       operation:mirror?{kind:"mirror"}:{kind:"color",map,layers:range}
     });
     if("id" in result){
       await post(path+"/reviews",{revisionId:result.id,expectedActiveRevisionId:a.revisionId,decision:"approve"});
       done(result.id);
     }else show(result);
   }catch{say(t("未能完成，请核对有效版本、选区和颜色变化。","Check the active revision and color selection."))}
   finally{lock(false)}
 }
 return <dialog ref={dialog} className="ws-model ws-change" onCancel={e=>{e.preventDefault();if(!busy)close()}}>
 <div className="row"><b>{mirror?t("水平镜像","Mirror"):t("选择体素颜色与高度","Select colors and layers")}</b><i/><button disabled={busy} onClick={close}>✕</button></div>
 <p>{instruction}</p>
 {options&&!mirror&&<fieldset disabled={busy} style={{border:0,padding:0}}>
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
 <button className="ws-primary full" disabled={!options||busy||(!mirror&&!map?.length)||!!preview&&!preview.canAdopt} onClick={submit}>{busy?t("正在重建…","Rebuilding…"):preview&&!preview.canAdopt?t("当前交付规则仅支持预览","Preview only under current delivery rules"):preview?t("确认采用新版本","Approve new revision"):t("预览修改","Preview edit")}</button>
 </dialog>
}

import {WorkspaceIcon as Icon} from "../shared/ui/workspace-icon";
import {createRoot} from "react-dom/client";
import {StudioLayout,type StudioItem} from "../features/project-workspace/agent/studio/layout";
import {useState} from "react";

function frame(id:string,i:number,size?:number,hero=false){
 return <canvas key={i} className={hero?"ws-hero":""} ref={asyncCanvas=>{
 if(!asyncCanvas)return;
 const img=new Image();img.onload=()=>{
 const s=img.height;asyncCanvas.width=asyncCanvas.height=s;
 asyncCanvas.getContext("2d")!.drawImage(img,i*s,0,s,s,0,0,s,s);
 if(hero){const box=asyncCanvas.parentElement!;asyncCanvas.style.width=Math.min(box.clientWidth,box.clientHeight)+"px"}
 };img.src="/agent-lab/"+id+".png";
 }} style={{width:size}}/>
}
const names=["青瓦暖灯小屋","道士行走","灵火祭坛","赤焰跑车","伐木斧","星际战机"];
const items=["cottage","down","B021","roadster","I001","fighter"].map((id,j)=>{
 const type=[0,2,1,0,1,0][j]!;
 return {name:names[j]!,type,id,thumb:frame(id,type?0:1,42)};
});
function Sample(){
 const [item,choose]=useState<StudioItem>(items[0]!);
 const n=[8,1,4][item.type]!;
 return <StudioLayout project="像素冒险岛" back="/" t={s=>s} items={items} selected={item} recent={[item]} choose={choose}
 stage={<div className="ws-stage center">{frame(item.id,item.type?0:1,undefined,true)}</div>}
 timeline={<><div className="center">{n!==1&&<button>{n===8?"▶ 自动旋转":"▶ 播放"}</button>}<small>{n===8?"右前方　·　45°":n===4?"第 1 / 4 帧":"静态精灵"}</small></div>
 {n!==1&&<div className="row panel ws-strip">{Array.from({length:n},(_,j)=><button key={j} className={j===(item.type?0:1)?"active":""}>{frame(item.id,j)}</button>)}</div>}</>}
 version="V1" versions={<select><option>V1</option></select>}
 colors={["#37686a","#c6b79d","#7ccfc1","#a48273","#704b40","#3f2d3b","#6f6b5b"]}
 meta={["3D 体素　·　128 × 128 px　·　8 方向","2D 精灵　·　32 × 32 px","动画　·　32 × 32 px　·　4 帧"][item.type]}
 messages={<><div className="bubble">生成{item.name}</div><p>已生成{item.name}，可以预览、调整颜色或直接导出。</p></>}
 dock={<footer><div className="row"><button className="active ws-target">修改 · {item.name}</button><button>＋ 新建</button><i/><select disabled><option>{["3D 体素","2D 精灵","动画"][item.type]}</option></select></div>
 <textarea placeholder="想怎么修改？试试换成红色、冰蓝色或水平镜像…"/>
 <div className="row"><button className="tile"><Icon name="sparkles"/>{item.type===0?"屋顶换成暖橙色":"换成冰蓝色"}</button><i/><small>只读预览</small><button className="ws-primary">修改 ↑</button></div></footer>}
 save={()=>{}} quick={()=>{}}/>;
}
createRoot(document.body).render(<Sample/>);

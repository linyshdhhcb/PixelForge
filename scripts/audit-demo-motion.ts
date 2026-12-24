import { readAtlas, inspectFrames } from "@/lib/media/frame-quality";

const game = (path:string) => Bun.file(new URL("../demos/"+path, import.meta.url));
const image = async(path:string) => readAtlas(await game(path).bytes());
async function table(path:string) {
  const source=await game(path).text();
  return JSON.parse(source.slice(source.indexOf("{"),source.lastIndexOf("}")+1)) as Record<string,number[]>;
}

const stripsForReview=new Map<string,{file:string;rects:number[][];width:number;height:number}>();
const clips: Array<{game:string;action:string;direction:string;quality:ReturnType<typeof inspectFrames>["summary"]}>=[];
const groups=new Map<string,Map<string,Set<number>>>();
function check(game:string,action:string,direction:string,atlas:Awaited<ReturnType<typeof image>>,n:number,rect:(i:number)=>number[]){
  if(!Number.isInteger(n)||n<1||n>4096)throw Error("Bad frame count: "+action);
  const {palette,summary}=inspectFrames(atlas,Array.from({length:n},(_,i)=>({rect:rect(i)})));
  const file=game==="shenyuan-mojian"?"demo-03/assets/atlas.png":
    game+"/assets/"+(action==="walk"?direction:action)+".png";
  stripsForReview.set([game,action,direction].join("/"),{file,width:atlas.width,height:atlas.height,
    rects:Array.from({length:n},(_,i)=>rect(i))});
  clips.push({game,action,direction,quality:summary});
  const key=game+"/"+action;
  const group=groups.get(key)??new Map<string,Set<number>>();
  group.set(direction,palette);
  groups.set(key,group);
}
for(const id of ["up","down","left","right","idle","hoe","pour","pick","sit"]){
  const atlas=await image("yimu-xiantian/assets/"+id+".png");
  const walk=["up","down","left","right"].includes(id);
  if(atlas.width!==128||atlas.height!==32)throw Error("Unexpected strip: "+id);
  check("yimu-xiantian",walk?"walk":id,walk?id:"base",atlas,4,i=>[i*32,0,32,32]);
}
const mech=await table("gangtie-yujin/src/assets.js");
for(const id of ["M001","M002","M003"]){
  const [w,h,n,rows]=mech[id]!;
  const atlas=await image("gangtie-yujin/assets/"+id+".png");
  if(!w||!h||!n||rows!==8||w*n!==atlas.width||h*rows!==atlas.height)throw Error("Unexpected grid: "+id);
  for(const [row,direction] of ["E","SE","S","SW","W","NW","N","NE"].entries())
    check("gangtie-yujin",id,direction,atlas,n,i=>[i*w,row*h,w,h]);
}
const frames=await table("demo-03/src/atlas.js");
const dungeon=await image("demo-03/assets/atlas.png");
// The game mirrors east for west. Common enemies have no north strip;
// guardians use a single side view. Never fabricate a missing facing.
const strips: [number,string[]][]=[];
for(let id=1;id<=18;id++)strips.push([id,["e","n","s"]]);
for(let enemy=0;enemy<12;enemy++)for(let action=0;action<3;action++)
  strips.push([21+enemy*5+action,["e","s"]]);
for(let floor=0;floor<10;floor++)for(let action=0;action<5;action++)
  strips.push([93+23*floor+action,["e"]]);
for(const [id,dirs] of strips)for(const d of dirs){
  const [start,n,size]=frames[id+d]??[];
  if(start===undefined||!n||!size||size>64)throw Error("Missing hero strip "+id+d);
  check("shenyuan-mojian",String(id),d,dungeon,n,i=>[(start+i)%64*64,Math.floor((start+i)/64)*64,size,size]);
}
// Measure near matches in both directions. Exact RGB overlap is retained
// separately because a one-level highlight shift should not flag a new identity.
function coverage(a:Set<number>,b:Set<number>){
  let matched=0;
  for(const x of a)for(const y of b){
    const dr=(x>>16)-(y>>16),dg=((x>>8)&255)-((y>>8)&255),db=(x&255)-(y&255);
    if(dr*dr+dg*dg+db*db<=24*24){matched++;break}
  }
  return matched/Math.max(1,a.size);
}
const consistency=[];
for(const [name,group] of groups){
  const entries=[...group];
  for(let i=0;i<entries.length;i++)for(let j=i+1;j<entries.length;j++){
    const [from,a]=entries[i]!,[to,b]=entries[j]!;
    const shared=[...a].filter(color=>b.has(color)).length;
    const overlap=shared/Math.max(1,Math.min(a.size,b.size));
    const near=Math.min(coverage(a,b),coverage(b,a));
    consistency.push({name,from,to,overlap,near,review:near<0.5});
  }
}
const totals={
  clips:clips.length,frames:clips.reduce((n,c)=>n+c.quality.frames,0),
  empty:clips.filter(c=>c.quality.empty.length).length,frozen:clips.filter(c=>c.quality.frozen).length,
  jumps:clips.filter(c=>c.quality.jumps.length).length,lowOverlap:consistency.filter(x=>x.review).length
};
const report=JSON.stringify({totals,clips,consistency},null,2);
console.log(report);
if(process.argv.includes("--review")){
  const root=new URL("../artifacts/qa/",import.meta.url);
  const row=(key:string,mark=-1)=>{
    const strip=stripsForReview.get(key)!;
    return '<div class="row"><b>'+key+'</b>'+strip.rects.map(([x=0,y=0,w=1],i)=>{
      const scale=96/w;
      return '<span class="'+(i===mark?'alert':'')+'" style="background-image:url(../../demos/'+strip.file+
        ');background-size:'+strip.width*scale+'px '+strip.height*scale+'px;background-position:'+(-x*scale)+'px '+(-y*scale)+'px">'+i+'</span>';
    }).join("")+"</div>";
  };
  const jumps=clips.flatMap(c=>c.quality.jumps.map(j=>row([c.game,c.action,c.direction].join("/"),j.index)));
  const pairs=consistency.filter(p=>p.review).map(p=>'<section>相近色覆盖 '+Math.round(p.near*100)+'%'+
    row(p.name+"/"+p.from)+row(p.name+"/"+p.to)+'</section>');
  const html='<!doctype html><meta charset=utf-8><title>PixelForge 动作复查</title><style>body{background:#121b2a;color:#ecf5ff;font:16px system-ui;padding:20px}section{padding:16px 0;border-top:1px solid #425378}.row{display:flex;align-items:center;gap:6px;overflow:auto;margin:12px 0}b{min-width:210px;color:#80ecdd}span{flex:none;width:96px;height:96px;background-color:#25374e;image-rendering:pixelated;font:12px monospace}.alert{box-shadow:inset 0 0 0 2px #ffb770}</style>'+
    '<h1>动作复查 · '+totals.clips+' 段 / '+totals.frames+' 帧</h1><a style="color:cyan" href="demo-motion.json">完整数据</a>'+
    '<h2>可见底边变化 · '+jumps.length+' 段</h2>橙框标出变化后的帧，编号从 0 开始。特效也会影响边界。'+jumps.join("")+
    '<h2>方向配色复查 · '+pairs.length+' 对</h2>'+pairs.join("");
  await Bun.write(new URL("demo-motion.json",root),report);
  await Bun.write(new URL("demo-motion.html",root),html);
}
if(totals.empty)process.exitCode=1;

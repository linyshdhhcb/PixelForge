import { trialActive, recordTrialFrame } from "../review/trial";

type Rect = [number, number, number, number];
type Feature = { area:Rect; kind:"cutout"|"material"; color?:[number,number,number] };
type Evidence = { kind:"missing"|"filled"|"fragmented"|"color"|"edge"; area: Rect; count:number };

function validate(p:Uint8Array,n:number) {
  if (!Number.isInteger(n) || n<1 || n>1024 || p.length!==4*n*n) throw Error("Invalid RGBA grid");
}
function bounds(ids:number[], n:number):Rect {
  let l=n,t=n,r=0,b=0;
  for (const i of ids) {
    const x=i%n,y=Math.floor(i/n);
    l=Math.min(l,x); t=Math.min(t,y); r=Math.max(r,x); b=Math.max(b,y);
  }
  return [l,t,r+1,b+1];
}
function rgb(p:Uint8Array,i:number) {
  return p[4*i]! * 65536 + p[4*i+1]! * 256 + p[4*i+2]!;
}
function neighbors(i:number,n:number) {
  const a:number[]=[];
  if(i%n) a.push(i-1);
  if(i%n<n-1) a.push(i+1);
  if(i>=n) a.push(i-n);
  if(i<n*n-n) a.push(i+n);
  return a;
}

// Half-open regions in native pixels. Never infer a mandatory feature from a color histogram.
export function inspectMaterial(p:Uint8Array,n:number,options:{
  reference?:Uint8Array; features?:Feature[]; background?:number;
}={}) {
  validate(p,n);
  const old = options.reference;
  if(old) validate(old,n);
  const visible = (a:Uint8Array,i:number)=>a[4*i+3]!>=128;
  const evidence:Evidence[]=[];
  const note = (kind:Evidence["kind"],ids:number[])=>{
    if(ids.length) evidence.push({kind,area:bounds(ids,n),count:ids.length});
  };
  for(const {area:[l,t,r,b],kind,color} of options.features??[]) {
    if(![l,t,r,b].every(Number.isInteger)||l<0||t<0||r>n||b>n||r<=l||b<=t) throw Error("Invalid feature bounds");
    const ids:number[]=[];
    let matched=false;
    for(let y=t;y<b;y++) for(let x=l;x<r;x++) {
      const i=y*n+x;
      if(!visible(p,i)) continue;
      ids.push(i);
      if(color && color.every((v,c)=>Math.abs(p[4*i+c]!-v)<=32)) matched=true;
    }
    if(kind==="cutout") note("filled",ids);
    else if(!ids.length) evidence.push({kind:"missing",area:[l,t,r,b],count:(r-l)*(b-t)});
    else if(color&&!matched) note("color",ids);
  }
  const removed:number[]=[], fragmented:number[]=[], weak:number[]=[];
  const levels=[0,0,0];
  const colors=new Map<number,{count:number;root:number;largest:number}>();
  const visited=new Uint8Array(n*n);
  for(let i=0;i<n*n;i++) {
    if(!visible(p,i)) {
      if(old&&visible(old,i)) removed.push(i);
      continue;
    }
    const light=(54*p[4*i]!+183*p[4*i+1]!+19*p[4*i+2]!)/256;
    const band=light<72?0:light<180?1:2;
    levels[band]=levels[band]!+1;
    const adjacent=neighbors(i,n);
    if(options.background!==undefined && Math.abs(light-options.background)<24 &&
      (adjacent.length<4||adjacent.some(j=>!visible(p,j)))) weak.push(i);
    const key=rgb(p,i);
    if(old && visible(old,i)) {
      const prior=rgb(old,i);
      const lost=adjacent.filter(j=>visible(old,j)&&visible(p,j)&&rgb(old,j)===prior&&rgb(p,j)!==key);
      if(lost.length>=2) fragmented.push(i);
    }
    if(visited[i]) continue;
    const queue=[i];
    visited[i]=1;
    for(let k=0;k<queue.length;k++) for(const j of neighbors(queue[k]!,n)) {
      if(!visited[j]&&visible(p,j)&&rgb(p,j)===key) { visited[j]=1; queue.push(j); }
    }
    const c=colors.get(key)??{count:0,root:i,largest:0};
    c.count+=queue.length;
    if(queue.length>c.largest) { c.largest=queue.length; c.root=i; }
    colors.set(key,c);
  }
  note("missing",removed);
  if(fragmented.length>=2) note("fragmented",fragmented);
  note("edge",weak);
  return {evidence,levels,groups:[...colors].sort((a,b)=>b[1].count-a[1].count).slice(0,6)};
}

export function materialHint(pixels:Uint8Array,n:number,image:Uint8Array) {
  if(!trialActive() || n>256) return "";
  recordTrialFrame(image);
  const {levels,groups,evidence}=inspectMaterial(pixels,n,{background:32});
  const areas=groups.map(([key,c])=>
    "#"+key.toString(16).padStart(6,"0")+" "+c.largest+"/"+c.count+" at "+c.root%n+","+Math.floor(c.root/n));
  return "\nNative material check. Shadow/mid/light pixels "+levels.join("/")+
    ". Largest connected area/total per color and its first x,y: "+areas.join("; ")+
    ". Weak edges against dark background: "+(evidence[0]?.count??0)+
    ". Check the requested color belongs on the correct part. Keep structural openings clear. "+
    "Avoid a dominant near-black fill that hides the subject. Cluster highlights along planes. "+
    "Preserve intentional patterns and shared silhouettes across states.";
}

export function materialInstructions(multi = false) {
  if (!trialActive()) return [];
  return [
    "For a series preserve explicitly shared dimensions, materials, and silhouette landmarks in the same pixel coordinates. Limit intentional variation to the requested regions. Do not force different materials to share hues.",
    "Before drawing, attach the required colors to their specific parts, reserve openings and plan readable shadow/base/light clusters. Keep a consistent outside contour for UI states. Do this silently.",
    "Use compact JSON, no commentary or empty fields. A polygon takes 3 to 12 points as objects with x and y, never pairs. Split longer contours into overlapping planes. Use #RRGGBB. The fields w and h are positive extents.",
    multi ? "Target 8–12 shared operations and 2–5 per state. State names must exactly match the provided list. Omit repeated details by sharing the base."
      : "Target 10–16 operations total, at most 24. On review prefer a short indexed correction to a full redraw.",
  ];
}

import type { Feature } from "./contract";

// Measure the unoccluded layer. A cloak covering a sword in the final composite
// should not shrink its reference geometry. Positions and left/right are handled
// separately by the renderer.
export function measurePart(feature: Feature, rgba: Uint8Array) {
  let left=64, top=64, right=-1, bottom=-1, area=0, isolated=0;
  const colors=new Map<string,number>();
  for(let i=0;i<rgba.length;i+=4) {
    if(!rgba[i+3]) continue;
    const x=(i/4)%64, y=Math.floor(i/256);
    left=Math.min(left,x); right=Math.max(right,x);
    top=Math.min(top,y); bottom=Math.max(bottom,y);
    const color="#"+Buffer.from(rgba.subarray(i,i+3)).toString("hex");
    colors.set(color,(colors.get(color)??0)+1);
    // Count single-texel islands, including diagonal neighbours as connected.
    let connected=false;
    for(let dy=-1;dy<=1&&!connected;dy++)for(let dx=-1;dx<=1;dx++){
      if((dx||dy)&&x+dx>=0&&x+dx<64&&rgba[i+4*(dx+64*dy)+3]){connected=true;break}
    }
    if(!connected)isolated++;
    area++;
  }
  if(!area) throw Error("Empty character layer");
  // Ignore rare glints when judging the value range of structural masses.
  const ranked=[...colors.entries()].sort((a,b)=>b[1]-a[1]);
  const values=ranked.filter(([,count])=>count>=Math.max(2,area*.04)).map(([hex])=>{
    const rgb=parseInt(hex.slice(1),16);
    return Math.round(.2126*(rgb>>16)+.7152*((rgb>>8)&255)+.0722*(rgb&255));
  });
  const span=values.length?Math.max(...values)-Math.min(...values):0;
  const flags:string[]=[];
  if(area>=64&&["head","hair","body","garment"].includes(feature.role)){
    if(span<28||ranked[0]![1]/area>.92)flags.push("flat_material");
    if(isolated>Math.max(3,area*.06))flags.push("scattered_ink");
  }
  const art={dominant:ranked[0]![0],span,isolated,flags};
  return {art,part:feature.part,role:feature.role,width:right-left+1,height:bottom-top+1,area,
    colors:Object.fromEntries([...colors].map(([key,n])=>[key,n/area]))};
}
type Part=ReturnType<typeof measurePart>;
export function compareParts(reference:Part[],current:Part[]) {
  const comparisons=[];
  for(const part of current) {
    const base=reference.find(p=>p.part===part.part);
    if(!base || !["gear","mark","head","garment","body"].includes(part.role)) continue;
    const overlap=Object.entries(base.colors).reduce((n,[color,share])=>
      n+Math.min(share,part.colors[color]??0),0);
    const flags:string[]=[];
    if(overlap<.35) flags.push("palette");
    const gear=part.role==="gear";
    const extent=(p:Part)=>gear?Math.max(p.width,p.height):p.height;
    const ratio=extent(part)/extent(base);
    if(Math.abs(extent(part)-extent(base))>2 && (ratio<.72 || ratio>1.35))
      flags.push(gear?"equipment_length":"height");
    if(part.area<base.area*.38 || part.area>base.area*2.6) flags.push("area");
    comparisons.push({part:part.part,role:part.role,overlap,ratio,flags});
  }
  return comparisons;
}

import { compileVoxels } from "./grid";
import type { VoxelRecipe } from "@/contracts/voxel";
import { weld } from "./weld";

function shortLinks(data:Uint8Array,grid:32|48,gap:1|2) {
  if (data.some(v=>v>12)) return [];
  const pad=(grid-32)/2;
  return weld(data,grid,gap).flatMap(op=>{
    if(op.op!=="box") return [];
    const [x,h,y]=op.min; if(x===undefined||y===undefined||h===undefined) return [];
    if (x-pad<0 || x-pad>31 || y-pad<0 || y-pad>31) return [];
    return [{x:x-pad,y:y-pad,z:h,color:op.c}];
  });
}

export function joinSections(recipe:VoxelRecipe,gap:1|2) {
  if (!recipe.slices || recipe.version!=="voxel-recipe/3") return;
  const model=compileVoxels(recipe);
  if(model.components===1) return;
  const links=shortLinks(model.data,recipe.grid,gap);
  if(!links.length) return;
  const bytes=Buffer.from(recipe.slices,"base64");
  for(const link of links) {
    const i=link.z*1024+link.y*32+link.x;
    if(i>=bytes.length||bytes[i]) return;
    bytes[i]=link.color;
  }
  const candidate={...recipe,slices:bytes.toString("base64")};
  const checked=compileVoxels(candidate);
  if(checked.components===1) return {recipe:candidate, ...checked, links};
}

export function connectionAdvice(data:Uint8Array,grid:32|48) {
  const points=shortLinks(data,grid,2).map(({x,y,z})=>[x,y,z]);
  return points.length ? " Nearby gaps [x,y,z] "+JSON.stringify(points)+
    ". Prefer shifting detached accents onto the surface. Do not close intended openings." : "";
}

// Each hit is one plus the index in the original z-major slice buffer. No outline pixels.
export function sectionEvidence(raw:Uint8Array, frames:Uint16Array[]) {
  const height=raw.length/1024;
  if(!Number.isInteger(height)||height<12||height>40||frames.length!==8) throw Error("Invalid slice stack");
  const observed=new Uint8Array(raw.length);
  const perView=frames.map((hits,k)=>{
    if((hits.length!==4096&&hits.length!==16384)||hits.length!==frames[0]!.length) throw Error("Invalid projection");
    const colors=new Map<number,number>();
    for(const hit of hits) {
      if(!hit) continue;
      const idx=hit-1, c=raw[idx];
      if(!c) throw Error("Projected cell outside model");
      observed[idx]=observed[idx]!|1<<k;
      colors.set(c-1,(colors.get(c-1)??0)+1);
    }
    return [...colors].sort((a,b)=>b[1]-a[1]);
  });
  const bands=[];
  for(let z=0;z<height;z+=4) {
    let l=32,r=-1,back=32,front=-1,thin=0,hidden=0;
    for(let i=z*1024;i<Math.min(raw.length,(z+4)*1024);i++) {
      if(!raw[i]) continue;
      const x=i%32,y=(i>>5)%32;
      l=Math.min(l,x);r=Math.max(r,x);back=Math.min(back,y);front=Math.max(front,y);
      const edges=[x===0||!raw[i-1],x===31||!raw[i+1],y===0||!raw[i-32],y===31||!raw[i+32]];
      if((edges[0]&&edges[1])||(edges[2]&&edges[3])) thin++;
      if(!observed[i] && edges.some(Boolean)) hidden++;
    }
    if(r>=0) bands.push({z,x:[l,r],y:[back,front],thin,hidden});
  }
  return {perView,bands,observed};
}

export function sectionHints(raw:Uint8Array,frames:Uint16Array[]) {
  const {perView,bands}=sectionEvidence(raw,frames);
  const faces=[0,2,4,6].map(i=>i*45+"° "+perView[i]!.slice(0,5).map(([c,n])=>c+":"+n).join(" "));
  return "\nNative geometry (no outlines), visible material index:pixel count "+faces.join(" / ")+
    ". For each four-layer band: bottom z, occupied x/y ranges, thin cells and hidden side surfaces. "+
    JSON.stringify(bands)+
    "\nPreserve deliberate openings, narrow blades and depth. If details are buried, move their color to existing exposed cells. "+
    "Check back and side readability, not just the first view. No detached decorative pixels.";
}

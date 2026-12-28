import { VOXEL_LIMITS, type SharedPart } from "@/contracts/voxel";
import { DomainFailure } from "@/server/errors";
import { isVoxelRampPalette } from "@/domain/production/voxel-palette";
import { weld } from "./weld";
import { sculpt } from "./sculpt";
import { finishSurface } from "./surface";

type Bounds = [number,number,number,number,number,number];
const faces = ["front","back","left","right","top"];
function invalid(reason:string):never {
  throw new DomainFailure("validation_failed","Invalid voxel assembly",{reason});
}

// Paint in the local tangent plane on the first occupied cell of each ray.
// This follows a curved surface and never adds a floating decal across a hole.
function stamp(shape:string, b:Bounds, n:number, data:Uint8Array, paint:(i:number)=>void, scan:(count:number)=>void) {
  const side=shape==="left" || shape==="right", up=shape==="top";
  const u=side ? 2 : 0, v=up ? 2 : 1;
  const dStride=side ? 1 : up ? n : n*n;
  for (let y=b[v];y<=b[v+3]!;y++) for (let x=b[u];x<=b[u+3]!;x++) {
    const base=x*(side ? n*n : 1)+y*(up ? n*n : n);
    for (let k=0;k<n;k++) {
      scan(1);
      const depth=shape==="left" || shape==="back" ? k : n-1-k;
      const i=base+depth*dStride;
      if (data[i]) { paint(i); break; }
    }
  }
}

function inside(shape:SharedPart["shape"], b:Bounds, x:number, y:number, z:number) {
  const [x0,y0,z0,x1,y1,z1]=b;
  const dx=x1-x0+1, dy=y1-y0+1, dz=z1-z0+1;
  const u=(2*x-x0-x1)/dx, v=(2*y-y0-y1)/dy, w=(2*z-z0-z1)/dz;
  switch (shape) {
    case "round": return u*u+v*v+w*w<=1;
    case "column": return u*u+w*w<=1;
    case "ring":
    case "bowl": {
      const r=u*u+w*w;
      return r<=1 && ((shape==="bowl" && y===y0) || r>=(1-2/Math.max(3,Math.min(dx,dz)))**2);
    }
    case "frustum": return u*u+w*w<=Math.max(1/dx**2+1/dz**2,(1-.42*(y-y0)/dy)**2);
    case "vault": {
      // Round the upper part of an upright U in the XY plane, not along the depth axis.
      const radius=Math.min(dx/2,dy);
      const h=Math.max(0,y-y1+radius-.5);
      return u*u+(h/radius)**2<=1;
    }
    case "fanLeft":
    case "fanRight": {
      // A convex leading edge with a concave heel. A central spine joins the two tips.
      const i=shape==="fanRight" ? x-x0 : x1-x;
      return i>=Math.round(.32*(dx-1)*v*v) && i<=dx-1-Math.round(.48*(dx-1)*v*v);
    }
    case "dome": return u*u+w*w+((y-y0)/dy)**2<=1;
    case "arch": return w*w+((y-y0)/dy)**2<=1;
    case "bevel": {
      // Chamfer the long edges of a solid without losing thin trim.
      const radius=Math.min(3,Math.floor(Math.min(dx,dy,dz)/4));
      const a=Math.min(x-x0,x1-x), c=Math.min(z-z0,z1-z), h=Math.min(y-y0,y1-y);
      return Math.min(a+c,c+h,h+a)>=radius;
    }
    case "handle": {
      const top=y1-y, edge=Math.min(x-x0,x1-x);
      const cut=Math.min(3,Math.floor(dx/4),Math.floor(dy/3));
      return edge+top>=cut && (edge===0 || top===0 || edge+top<=cut+1);
    }
    case "blade": return Math.abs(2*x-x0-x1)<=Math.max(1,Math.ceil(dx*Math.min(1,(y1-y+.5)/(.26*dy)))-1);
    case "cone": return u*u+w*w<=Math.max(1/dx**2+1/dz**2,((y1-y+1)/dy)**2);
    case "gable":
    case "taper":
      // Preserve existing frozen silhouettes, including their centre pair.
      return Math.abs(2*x-x0-x1)<=Math.ceil(dx*(y1-y+1)/dy) &&
        (shape==="gable" || Math.abs(2*z-z0-z1)<=Math.ceil(dz*(y1-y+1)/dy));
    default: return true;
  }
}

export function projectParts(parts:SharedPart[], n:32|48, colors:number, palette?:readonly string[], aligned=false) {
  const data=new Uint8Array(n**3), owner=new Uint8Array(data.length);
  const solid=new Uint8Array(data.length), hits=new Uint32Array(parts.length);
  // Solids visit every cell in their scaled bounds. A paint ray stops at its first hit.
  let scanned=0;
  function scan(count:number) {
    scanned+=count;
    if (scanned>VOXEL_LIMITS.scanned) invalid("voxel_scan_limit");
  }
  const ramps=palette && isVoxelRampPalette(palette);
  if (palette && palette.length!==colors) invalid("voxel_colors");
  for (const [index,part] of parts.entries()) {
    const {bounds,shape,color}=part;
    if (color>colors || (shape!=="beam" && [0,1,2].some(i=>bounds[i]!>bounds[i+3]!))) invalid("voxel_bounds");
    const face=faces.includes(shape), {target,mask}=part;
    if(target!==undefined && (!face || target>index || faces.includes(parts[target-1]!.shape) || parts[target-1]!.shape==="cut"))
      invalid("voxel_target");
    // Top-down local slice for boxes/cuts. Stamps use their own tangent plane.
    const u=shape==="left" || shape==="right" ? 2 : 0;
    const v=face && shape!=="top" ? 1 : 2;
    const width=bounds[u+3]!-bounds[u]!+1, height=bounds[v+3]!-bounds[v]!+1;
    if(mask && ((!face && shape!=="box" && shape!=="cut") || mask.length!==height ||
      mask.some(row=>row.length!==width) || !mask.some(row=>row.includes("#")))) invalid("voxel_mask");
    const local=(x:number)=>Math.ceil((x+.5)*32/n)-1;
    const paint=(i:number)=>{
      if(target!==undefined && solid[i]!==target) return;
      if(mask) {
        const col=local(u===0 ? i%n : Math.floor(i/(n*n)))-bounds[u]!;
        const row=v===1 ? bounds[4]!-local(Math.floor(i/n)%n) : local(Math.floor(i/(n*n)))-bounds[2]!;
        if(mask[row]?.[col]!=="#") return;
      }
      hits[index]=hits[index]!+1;
      if(!face) solid[i]=shape==="cut" ? 0 : index+1;
      data[i]=shape==="cut" ? 0 : color;
      owner[i]=shape==="cut" ? 0 : index+1;
    };
    if (shape==="beam") {
      const p=bounds.map(v=>Math.round(v*(n-1)/31));
      for (const op of sculpt("beam",p.slice(0,3),p.slice(3),color,Math.round(n/16),n)) {
        if (op.op!=="box") continue;
        const [a,b,c]=op.min as [number,number,number];
        scan((op.max[0]!-a+1)*(op.max[1]!-b+1)*(op.max[2]!-c+1));
        for(let z=c;z<=op.max[2]!;z++) for(let y=b;y<=op.max[1]!;y++)
          for(let x=a;x<=op.max[0]!;x++) paint(x+n*(y+n*z));
      }
      continue;
    }
    const b=bounds.map((v,i)=>Math.round((v+(i>=3?1:0))*n/32)-(i>=3?1:0)) as Bounds;
    if (faces.includes(shape)) { stamp(shape,b,n,data,paint,scan); continue; }
    const [x0,y0,z0,x1,y1,z1]=b;
    scan((x1-x0+1)*(y1-y0+1)*(z1-z0+1));
    for(let z=z0;z<=z1;z++) for(let y=y0;y<=y1;y++) for(let x=x0;x<=x1;x++) {
      if (inside(shape,b,x,y,z)) paint(x+n*(y+n*z));
    }
  }
  for(const op of weld(data,n,2)) if(op.op==="box") data[op.min[0]!+n*(op.min[1]!+n*op.min[2]!)]=op.c;
  if (ramps) finishSurface(data,owner,parts,n,aligned);
  if (palette) {
    // Translate by the first occupied slice, not by a stamp or a nominal
    // ellipsoid boundary. Preserve all offsets inside the assembly.
    let floor:number=n;
    for(let i=0;i<data.length;i++) if(data[i]) floor=Math.min(floor,Math.floor(i/n)%n);
    if (floor>0 && floor<n) for (let z=0;z<n;z++) {
      const start=z*n*n, end=start+n*n;
      for (const cells of [data,owner,solid]) {
        cells.copyWithin(start,start+floor*n,end);
        cells.fill(0,end-floor*n,end);
      }
    }
  }
  const top=Buffer.alloc(n*n),side=Buffer.alloc(n*n),front=Buffer.alloc(n*n),back=Buffer.alloc(n*n);
  for(let z=0;z<n;z++) for(let y=0;y<n;y++) for(let x=0;x<n;x++){
    const c=data[x+n*(y+n*z)]!;
    if(!c) continue;
    const row=(n-1-y)*n;
    // In the +X camera screen right points towards -Z. Older sheets use +Z.
    top[z*n+x]=front[row+x]=side[row+(palette ? n-1-z : z)]=c;
    back[row+n-1-x] ||= c;
  }
  return {data,owner,solid,hits,scanned,views:{top:top.toString("base64"),front:front.toString("base64"),side:side.toString("base64"),back:back.toString("base64")}};
}

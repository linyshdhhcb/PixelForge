import type { SharedPart } from "@/contracts/voxel";

// Bake the finish in model space. The editable VOX, GLB and orthographic
// projections then agree on all material boundaries, even in unlit viewers.
export function finishSurface(data: Uint8Array, owner: Uint8Array, parts: SharedPart[], n: number, aligned=false) {
  const plane = n*n;
  const has = (x:number,y:number,z:number) => x>=0 && y>=0 && z>=0 && x<n && y<n && z<n &&
    !!data[x+n*y+plane*z];
  const design = (x:number) => aligned ? Math.ceil((x+.5)*32/n)-1 : Math.floor((x+.5)*32/n);
  for (let i=0;i<data.length;i++) {
    const c=data[i]!;
    // Entries 1, 11 and 12 are reserved for ink, the focal accent and glints.
    if (c<2 || c>10 || !owner[i]) continue;
    const part=parts[owner[i]!-1]!;
    const material=part.material ?? "matte";
    if (material==="ink") continue;
    const x=i%n, y=Math.floor(i/n)%n, z=Math.floor(i/plane);
    const up=!has(x,y+1,z), down=!has(x,y-1,z);
    const left=!has(x-1,y,z), right=!has(x+1,y,z);
    const front=!has(x,y,z+1), back=!has(x,y,z-1);
    if (!(up || down || left || right || front || back)) continue;
    const X=design(x), Y=design(y), Z=design(z);
    const u=front || back ? X : Z;
    const [x0,y0,z0,x1,y1,z1]=part.bounds as [number,number,number,number,number,number];
    const height=y1-y0+1, width=front || back ? x1-x0+1 : z1-z0+1;
    const t=(Y-y0+.5)/height;
    const s=(u-(front || back ? x0 : z0)+.5)/width;
    const start=2+3*Math.floor((c-2)/3);
    // Short overhangs, contact seams and the underside of a ledge receive
    // a single shade step. Never let sampling wrap into the next row.
    const shadow=(front && has(x,y+1,z+1)) || (back && has(x,y+1,z-1)) ||
      (left && has(x-1,y+1,z)) || (right && has(x+1,y+1,z));
    let step=0;
    if (shadow || (down && !up)) step=-1;
    else if (up && (left || front || back || right)) step=1;
    else if (right && !up) step=-1;
    else if (left && front) step=1;
    if (!shadow && width>=4 && height>=3) {
      switch (material) {
        case "metal":
        case "glass":
          if (s<.16 || (s>.57 && s<.69 && t>.42)) step=1;
          else if (s>.78 || t<.18) step=-1;
          if (s<.2 && t>.72 && t<.91 && c>start) { data[i]=12; continue; }
          break;
        case "wood":
          if (height>=7 || width>=8) {
            const across=width>height ? Y-y0 : u;
            const along=width>height ? u : Y;
            if (across%5===0 && !up) step=-1;
            else if (across%5===1 && (along+across)%8<4) step=1;
          }
          break;
        case "tile":
        case "stone": {
          const row=material==="tile" && up ? (part.shape==="gable" ? X : Z) : Y;
          const col=material==="tile" && up ? (part.shape==="gable" ? Z : X) : u;
          if (row%4===0 || (col+3*Math.floor(row/4))%7===0) step=-1;
          else if (row%4===1 && (up || left)) step=1;
          break;
        }
        case "leaf": {
          // Contiguous clusters, stable across cameras and grid sizes.
          const cluster=(Math.floor((X+Z%3)/3)*7+Math.floor(Y/3)*3+Math.floor(Z/4)*5)%11;
          if (t<.28 || cluster===0) step=-1;
          else if ((up || t>.60) && cluster<6) step=1;
          else if (!up && s>.7) step=-1;
          break;
        }
        case "cloth":
          if (t<.15 || (u%5===0 && t<.56)) step=-1;
          else if (t>.84 && s<.6) step=1;
          break;
        case "matte":
          if (!up && t<.16) step=-1;
      }
    }
    data[i]=Math.min(start+2,Math.max(start,c+step));
  }
}

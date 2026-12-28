// Evidence only. The caller supplies the mask of a named, protected part.
export function partDrift(reference:Uint8Array, actual:Uint8Array, size:number,
  locked:readonly ("palette"|"extent"|"edge")[]) {
  if(!Number.isInteger(size)||size<2||size>512||[reference,actual].some(a=>a.length!==size*size*4))
    throw Error("Invalid part raster");
  function signature(bytes:Uint8Array){
    const colors=new Set<number>();
    let l=size,r=-1,t=size,b=-1;
    const outline:number[]=[];
    for(let i=0;i<size*size;i++) {
      if(!bytes[i*4+3]) continue;
      const x=i%size,y=Math.floor(i/size);
      colors.add((bytes[i*4]!<<16)|(bytes[i*4+1]!<<8)|bytes[i*4+2]!);
      l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);
      if(!x||!y||x===size-1||y===size-1||[-1,1,-size,size].some(d=>!bytes[(i+d)*4+3])) outline.push(i);
    }
    return {palette:[...colors].sort().join(),extent:[l,t,r,b].join(),edge:outline.join()};
  }
  const a=signature(reference),b=signature(actual);
  return locked.filter(key=>a[key]!==b[key]);
}

// NW NE SE SW, in mask order. Atlas is a tightly packed 4x4 grid.
export function tileEdges(atlas:Uint8Array,n:number){
  if(!Number.isInteger(n)||n<2||n>512||atlas.length!==64*n*n)throw Error("Invalid corner atlas");
  const offset=(m:number,x:number,y:number)=>4*((Math.floor(m/4)*n+y)*4*n+(m%4)*n+x);
  const issues:{a:number;b:number;axis:string;pixel:number}[]=[];
  let checked=0;
  for(let a=0;a<16;a++)for(let b=0;b<16;b++)for(const axis of ["x","y"]){
    const right=axis==="x";
    if(right ? ((a>>1)&1)!==(b&1)||((a>>2)&1)!==(b>>3)
      : (a>>3)!==(b&1)||((a>>2)&1)!==((b>>1)&1))continue;
    checked++;
    for(let i=0;i<n;i++){
      const from=right?offset(a,n-1,i):offset(a,i,n-1);
      const to=right?offset(b,0,i):offset(b,i,0);
      if([0,1,2,3].some(k=>atlas[from+k]!==atlas[to+k]))issues.push({a,b,axis,pixel:i});
    }
  }
  return {checked,issues};
}
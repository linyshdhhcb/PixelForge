// Advisory only. A support phase or a side is never inferred from the prompt.
export type MotionAnchor = {
  floor: number;
  planted: number[];
  side?: { rgb: number; sign: -1 | 1 };
  turning?: boolean;
  playback: "once" | "loop";
};

export function continuity(frames: Uint8Array[], size: number, anchor: MotionAnchor) {
  if (!Number.isInteger(size) || size < 2 || size > 512 || frames.length < 2 || frames.length > 256 ||
      frames.some(f=>f.length!==size*size*4) || !Number.isInteger(anchor.floor) || anchor.floor<0 ||
      anchor.floor>=size || anchor.planted.some(i=>!Number.isInteger(i)||i<0||i>=frames.length))
    throw Error("Invalid motion input");
  const contact=new Set(anchor.planted);
  const warnings:{kind:"support"|"side"|"seam"; at:number; next?:number}[]=[];
  const samples=frames.map((rgba,at)=>{
    let x=0,y=0,n=0,foot=-1,marked=0,mx=0;
    for(let i=0;i<rgba.length;i+=4) {
      if(!rgba[i+3]) continue;
      const col=(i/4)%size;
      x+=col; y+=foot=Math.floor(i/4/size); n++;
      if(anchor.side && (rgba[i]!<<16 | rgba[i+1]!<<8 | rgba[i+2]!)===anchor.side.rgb) {
        marked++; mx+=col;
      }
    }
    if(!n) return null;
    const cx=x/n,cy=y/n;
    const offset=marked?mx/marked-cx:null;
    if(contact.has(at) && Math.abs(foot-anchor.floor)>Math.max(1,size/32))
      warnings.push({kind:"support",at});
    if(anchor.side && !anchor.turning && offset!==null && offset*anchor.side.sign < -Math.max(1,size/32))
      warnings.push({kind:"side",at});
    return {cx,cy,foot,offset};
  });
  if(anchor.playback==="loop" && samples.length>=3) {
    const jump=(i:number,j:number)=>{
      const a=samples[i], b=samples[j];
      return a&&b?Math.hypot(a.cx-b.cx,a.cy-b.cy):0;
    };
    const steps=samples.slice(1).map((_,i)=>jump(i,i+1)).sort((a,b)=>a-b);
    const last=samples.length-1;
    if(jump(last,0)>Math.max(2,size/16,2*steps[Math.floor((steps.length-1)/2)]!))
      warnings.push({kind:"seam",at:last,next:0});
  }
  return {samples,warnings};
}
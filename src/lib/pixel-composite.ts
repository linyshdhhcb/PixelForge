import type { EffectTrack } from "../contracts/pixel-project";
type BufferRGBA=Uint8ClampedArray;
export type Layer={name:string;visible:boolean;opacity:number;cells:BufferRGBA[]};
export type Book={layers:Layer[];layer:number;frame:number;fps:number;effect?:EffectTrack;durations?:number[]};

export function composite(b:Book,index=b.frame,override?:BufferRGBA){
  const first=b.layers[0];
  if(!first?.cells[index])throw new RangeError("Missing pixel frame");
  if(b.layers.length===1&&first.visible&&first.opacity===100)return override??first.cells[index];
  const out=new Uint8ClampedArray(first.cells[index].length);
  b.layers.forEach((layer,i)=>{
    if(!layer.visible||!layer.opacity)return;
    const src=i===b.layer&&override?override:layer.cells[index];
    if(!src||src.length!==out.length)throw new RangeError("Invalid layer size");
    for(let p=0;p<src.length;p+=4){
      const a=src[p+3]!*layer.opacity/25500;
      if(!a)continue;
      const under=out[p+3]!/255*(1-a),alpha=a+under;
      for(let k=p;k<p+3;k++)out[k]=(src[k]!*a+out[k]!*under)/alpha;
      out[p+3]=alpha*255;
    }
  });
  return out;
}

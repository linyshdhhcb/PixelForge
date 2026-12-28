import {z} from "zod";
import {canonicalDigest} from "@/domain/canonical-json";
import {digest} from "./evidence";

const id=z.string().min(1).max(128);
const index=z.int().min(0).max(4095);
const color=z.int().min(1).max(255);
export const LocalSelection=z.strictObject({
  kind:z.enum(["pixel","frame","tile","voxel"]),
  x:index,y:index,width:z.int().positive(),height:z.int().positive(),
  first:index,last:index,from:color,to:color
});
export type Selection=z.infer<typeof LocalSelection>;
const request=z.strictObject({key:id,project:id,revision:id,hash:z.string().length(64),selection:LocalSelection});
type Source={project:string; revision:string; kind:Selection["kind"];width:number;height:number;
  planes:number; paletteSize:number; pixels:Uint8Array};
type Candidate={parent:string;hash:string;changed:number;pixels:Uint8Array};

// One instance per authorized editing session. Planes are already decoded, zero means transparent.
// This isolated evaluator only produces a detached candidate. No provider or publication access.
export function localSession(readAuthorized:()=>Source|undefined,limit:number) {
  if(!Number.isSafeInteger(limit)||limit<0||limit>32)throw Error("invalid_limit");
  const receipts=new Map<string,{signature:string;result:Candidate}>();
  function preview(raw:unknown,signal:AbortSignal) {
    signal.throwIfAborted();
    const q=request.parse(raw),s=q.selection;
    function current(){
      const src=readAuthorized();
      if(!src||src.project!==q.project||src.revision!==q.revision||src.kind!==s.kind)throw Error("unavailable");
      const {width,height,planes,paletteSize,pixels}=src;
      if(![width,height,planes,paletteSize].every(v=>Number.isInteger(v)&&v>0&&v<=4096)||
        paletteSize>255||pixels.length>4194304||pixels.length!==width*height*planes||
        pixels.some(v=>v>paletteSize)||digest(pixels)!==q.hash)throw Error("invalid_source");
      if(s.x+s.width>width||s.y+s.height>height||s.first>s.last||s.last>=planes||
        (s.kind==="pixel"&&planes!==1)||(s.kind==="tile"&&s.first!==s.last)||
        Math.max(s.from,s.to)>paletteSize||s.from===s.to)throw Error("invalid_selection");
      return src;
    }
    const src=current(),{width,height,planes,paletteSize}=src;
    const signature=canonicalDigest({q,width,height,planes,paletteSize});
    const prior=receipts.get(q.key);
    if(prior){
      if(prior.signature!==signature)throw Error("conflict");
      return {...prior.result,pixels:prior.result.pixels.slice()};
    }
    if(receipts.size>=limit)throw Error("budget");
    const pixels=Uint8Array.from(src.pixels);
    let changed=0;
    for(let z=s.first;z<=s.last;z++)for(let y=s.y;y<s.y+s.height;y++)
      for(let x=s.x;x<s.x+s.width;x++){
        const i=(z*height+y)*width+x;
        if(pixels[i]===s.from){pixels[i]=s.to;changed++;}
      }
    if(!changed)throw Error("empty");
    const latest=current();
    if(latest.width!==width||latest.height!==height||latest.planes!==planes||latest.paletteSize!==paletteSize)
      throw Error("stale");
    let verified=0;
    for(let i=0;i<pixels.length;i++){
      if(latest.pixels[i]===pixels[i])continue;
      const x=i%width,y=Math.floor(i/width)%height,z=Math.floor(i/(width*height));
      if(x<s.x||x>=s.x+s.width||y<s.y||y>=s.y+s.height||z<s.first||z>s.last||
        latest.pixels[i]!==s.from||pixels[i]!==s.to)throw Error("protected");
      verified++;
    }
    signal.throwIfAborted();
    if(verified!==changed)throw Error("stale");
    const result={parent:q.revision,hash:digest(pixels),changed,pixels};
    receipts.set(q.key,{signature,result});
    return {...result,pixels:pixels.slice()};
  }
  return {preview,used:()=>receipts.size};
}
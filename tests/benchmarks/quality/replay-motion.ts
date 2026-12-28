import {strict as assert} from "node:assert";
import {readFileSync,lstatSync,writeFileSync} from "node:fs";
import sharp from "sharp";
import {continuity} from "@/server/generation/engines/animation/continuity";
import {digest} from "./probe";
import {openDigest} from "./suite";

const root="artifacts/qa/quality-v1";
for(const p of ["artifacts","artifacts/qa",root]) assert(lstatSync(p).isDirectory());
const versions=process.argv.slice(2);
assert(versions.length===3);
for(const [i,v] of versions.entries()){
  assert(/^v[1-9]\d?$/.test(v));
  const id="A0"+(i+1),dir=root+"/q05-"+v+"-"+id;
  assert(lstatSync(dir).isDirectory());
  function read(key:string){
    const file=dir+"/"+key,st=lstatSync(file);
    assert(st.isFile()&&st.size<=16777216);
    return readFileSync(file);
  }
  const rec=JSON.parse(read("metrics.json").toString());
  assert(rec.openDigest===openDigest&&rec.id===id&&rec.cycle==="q05-"+v);
  let tested=false;
  for(const [slot,clip] of rec.clips.entries()){
    const pv=clip.preview;
    if(pv?.kind!=="animation") continue;
    const key=slot+".png",data=read(key);
    assert(digest(data)===rec.files[key]);
    const frames:Buffer[]=[],delay:number[]=[];
    const n=pv.frames[0].rect[2];
    assert(Number.isInteger(n)&&n>=8&&n<=256&&pv.frames.length<=128);
    for(const {rect:[left,top,width,height],durationMs} of pv.frames){
      assert(width===n&&height===n&&Number.isInteger(durationMs)&&durationMs>0&&durationMs<=60000);
      frames.push(await sharp(data,{limitInputPixels:16777216}).extract({left,top,width,height}).ensureAlpha().raw().toBuffer());
      delay.push(durationMs);
    }
    const report=continuity(frames,n,{floor:n-1,planted:[],playback:pv.playback});
    const name=dir+"/motion-"+slot;
    await sharp(Buffer.concat(frames),{raw:{width:n,height:n*frames.length,channels:4,pageHeight:n}})
      .gif({delay,loop:pv.playback==="loop"?0:1,dither:0,keepDuplicateFrames:true}).toFile(name+".gif");
    const meta=await sharp(name+".gif",{animated:true}).metadata();
    assert(meta.pages===frames.length);
    writeFileSync(name+".json",JSON.stringify({...report,delay,playback:pv.playback,hashes:frames.map(f=>digest(f))}));
    console.log(id,slot,clip.direction,pv.playback,frames.length,report.warnings);
    if(tested)continue;
    // Frozen reference plus controlled corruptions. Padding avoids clipping the original.
    const size=n*2, y=n>>1;
    const reference=frames[0]!;
    function offset(dx:number,dy:number,side=1,source=reference){
      const rgba=Buffer.alloc(4*size*size);
      for(let r=0;r<n;r++)source.copy(rgba,4*((r+y+dy)*size+y+dx),r*n*4,(r+1)*n*4);
      rgba.set([1,2,3,255],4*(size*n+(side===1?size-1:0)));
      return rgba;
    }
    const floor=report.samples[1]!.foot+y;
    for(const kind of ["support","side","seam"] as const){
      const seq=frames.map(f=>offset(0,0,1,f));
      // For a one-shot only, simulate a separate loop at the rest pose.
      if(kind==="seam" && pv.playback!=="loop") seq.fill(offset(0,0));
      const at=kind==="seam"?seq.length-1:1;
      seq[at]=kind==="support"?offset(0,Math.floor(n/4),1,frames[at]):kind==="side"?offset(0,0,-1,frames[at]):offset(Math.floor(n/3),0,1,pv.playback==="loop"?frames.at(-1)!:reference);
      const result=continuity(seq,size,{floor,planted:[1],side:{rgb:0x010203,sign:1},playback:kind==="seam"?"loop":pv.playback});
      assert.deepEqual(result.warnings,[kind==="seam"?{kind,at,next:0}:{kind,at}]);
      console.log(id,kind,at);
    }
    tested=true;
  }
  assert(tested);
}
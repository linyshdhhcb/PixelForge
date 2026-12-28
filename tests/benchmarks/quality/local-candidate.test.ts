import {test,expect} from "bun:test";
import {localSession} from "@/server/generation/engines/review/local-candidate";
import {digest} from "@/server/generation/engines/review/evidence";

for(const kind of ["pixel","frame","tile","voxel"] as const)
for(const scenario of ["allow","outside","stale","foreign","duplicate","cancel"]){
  test(kind+" "+scenario,()=>{
    const planes=kind==="pixel"?1:4,first=planes===1?0:1,last=kind==="frame"||kind==="voxel"?2:first;
    const pixels=Buffer.alloc(planes*16,1);
    pixels[16*first+6]=0;
    const source={project:"p",revision:"r",kind,width:4,height:4,planes,paletteSize:3,pixels};
    const q={key:"k",project:"p",revision:"r",hash:digest(pixels),selection:{kind,x:1,y:1,width:2,height:2,first,last,from:1,to:2}};
    const ctrl=new AbortController();
    let calls=0;
    const session=localSession(()=>{
      if(scenario==="foreign")return undefined;
      if(++calls===2){
        if(scenario==="stale")return {...source,revision:"new"};
        if(scenario==="cancel")ctrl.abort();
      }
      return source;
    },1);
    if(scenario==="outside")q.selection.last=planes;
    const run=()=>session.preview(q,ctrl.signal);
    if(scenario==="allow"||scenario==="duplicate"){
      const candidate=run();
      expect(candidate.changed).toBe(4*(last-first+1)-1);
      for(let i=0;i<pixels.length;i++)
        expect(candidate.pixels[i]).toBe(i>=16*first&&i<16*(last+1)&&[5,6,9,10].includes(i%16)&&pixels[i]?2:pixels[i]!);
      if(scenario==="duplicate"){
        candidate.pixels.fill(0);
        expect(digest(run().pixels)).toBe(candidate.hash);
        expect(()=>session.preview({...q,key:"next"},ctrl.signal)).toThrow("budget");
        q.selection.to=3;
        expect(run).toThrow("conflict");
      }
      expect(session.used()).toBe(1);
    }else{
      expect(run).toThrow();
      expect(session.used()).toBe(0);
    }
    expect(digest(pixels)).toBe(q.hash);
  });
}
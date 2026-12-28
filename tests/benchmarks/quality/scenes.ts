import {strict as assert} from "node:assert";
import {lstatSync,readFileSync,writeFileSync} from "node:fs";
import sharp from "sharp";
import {digest} from "./probe";
import {openDigest} from "./suite";
import {tileEdges} from "@/server/generation/engines/review/series";

const root="artifacts/qa/quality-v1";
const cycle=process.argv[2]??"";
assert(/^q0[68]-v[1-9]\d?$/.test(cycle));
for(const dir of ["artifacts","artifacts/qa",root])assert(lstatSync(dir).isDirectory());
const scenes=[
  (x:number,y:number)=>x<3||y<3,
  (x:number,y:number)=>x>=3&&y>=3,
  (x:number,y:number)=>x>=2&&x<=3&&y>=2&&y<=3,
  (x:number,y:number)=>x===2||x===3,
  (x:number,y:number)=>x===2||x===3||y===2||y===3,
  (x:number,y:number)=>x===2,
];
for(const id of (cycle.startsWith("q08")?["T01","T02","T03","T04"]:["T01","T02","T03"])){
  const dir=root+"/"+cycle+"-"+id;
  assert(lstatSync(dir).isDirectory());
  function read(file:string){
    const path=dir+"/"+file,st=lstatSync(path);
    assert(st.isFile()&&st.size<=16777216);
    return readFileSync(path);
  }
  const rec=JSON.parse(read("metrics.json").toString());
  if(cycle.startsWith("q08")&&rec.result!=="delivered")continue;
  const data=read("0.png");
  assert(rec.openDigest===openDigest&&rec.id===id&&rec.cycle===cycle&&rec.slots[0].version.endsWith("+agent-autotile.2"));
  assert(rec.files["0.png"]===digest(data));
  const {data:atlas,info}=await sharp(data,{limitInputPixels:4194304}).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  assert.equal(info.width,info.height);
  const n=info.width/4;
  assert.deepEqual(tileEdges(atlas,n),{checked:128,issues:[]});
  const width=15*n,height=10*n,out=Buffer.alloc(width*height*4);
  for(const [j,land] of scenes.entries()){
    const masks:number[]=[];
    for(let y=0;y<5;y++)for(let x=0;x<5;x++){
      const mask=Number(land(x,y))+2*Number(land(x+1,y))+4*Number(land(x+1,y+1))+8*Number(land(x,y+1));
      masks.push(mask);
      for(let r=0;r<n;r++){
        const from=4*((Math.floor(mask/4)*n+r)*info.width+mask%4*n);
        const to=4*(((Math.floor(j/3)*5+y)*n+r)*width+(j%3*5+x)*n);
        atlas.copy(out,to,from,from+n*4);
      }
    }
    const x=j%4,y=j%5;
    const bad=Buffer.from(atlas),a=masks[y*5+x]!,b=masks[y*5+x+1]!;
    const row=1+j%(n-2),idx=4*((Math.floor(a/4)*n+row)*info.width+(a%4+1)*n-1);
    bad[idx]=bad[idx]!^1;
    assert(tileEdges(bad,n).issues.some(e=>e.a===a&&e.b===b&&e.axis==="x"&&e.pixel===row));
  }
  writeFileSync(root+"/"+cycle+"-"+id+".png",await sharp(out,{raw:{width,height,channels:4}}).png().toBuffer());
  console.log(id,n,128,scenes.length);
}
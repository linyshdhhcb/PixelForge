// Native-size gallery, grouped by frozen order. Failed orders keep their own row.
import {strict as assert} from "node:assert";
import {lstatSync, readFileSync, writeFileSync} from "node:fs";
import sharp from "sharp";
import {open,openDigest} from "./suite";
import {digest} from "./probe";

const [groups,...cycles]=process.argv.slice(2);
assert(groups && /^[SPATIVWFBC]+$/.test(groups) && groups.length<=10);
assert(cycles.length>0 && cycles.length<=5 && cycles.every(s=>/^(trial|q0[3-8]-v[1-9][0-9]?)$/.test(s)));
const root = "artifacts/qa/quality-v1";
for(const dir of ["artifacts","artifacts/qa",root]) assert(lstatSync(dir).isDirectory());
function bytes(path:string) {
  const st=lstatSync(path);
  assert(st.isFile() && st.size<=4194304);
  return readFileSync(path);
}
for (const group of new Set(groups)) {
  const layers:Array<{left:number;top:number;input:Buffer}>=[];
  let top=0, width=520;
  for(const item of open.filter(x=>x.id.startsWith(group))) {
    for(const cycle of ["baseline",...cycles]) {
      const folder=root+"/"+(cycle==="baseline"?"":cycle+"-")+item.id;
      assert(lstatSync(folder).isDirectory());
      const rec=JSON.parse(bytes(folder+"/metrics.json").toString());
      assert(rec.id===item.id && rec.openDigest===openDigest);
      const keys=Object.keys(rec.files??{}).filter(k=>item.brief.voxel?/^\d+-views\.png$/.test(k):/^\d+\.png$/.test(k));
      keys.sort((a,b)=>parseInt(a)-parseInt(b));
      const ok=rec.result==="delivered";
      console.log(item.id,cycle,ok?"ok":"failed",rec.calls,rec.drafts?.length??0,keys.length);
      const label=item.id+" "+cycle+" "+(ok?"ok":"failed");
      layers.push({left:4,top,input:Buffer.from(`<svg width="150" height="20"><text x="0" y="14" font-size="11" font-family="monospace" fill="${ok?"#9df4da":"#ffb982"}">${label}</text></svg>`)});
      let left=159,height=20;
      for(const key of keys) {
        const input=bytes(folder+"/"+key);
        assert.equal(digest(input),rec.files[key]);
        const m=await sharp(input,{limitInputPixels:4194304}).metadata();
        assert(m.width<=2048 && m.height<=2048);
        if(left+m.width>2210) { top+=height+4; left=159; height=20; }
        layers.push({left,top,input});
        height=Math.max(height,m.height);left+=m.width+6;
        width=Math.max(left,width);
      }
      top+=height+5;
    }
    top+=8;
  }
  assert(width*top<24000000);
  const result=await sharp({create:{width,height:top,channels:3,background:"#263145"}}).composite(layers).png().toBuffer();
  writeFileSync(root+"/compare-"+group+"-"+cycles.at(-1)+".png",result);
}

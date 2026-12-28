import {strict as assert} from "node:assert";
import sharp from "sharp";
import {readZip} from "@/lib/zip";
import {VoxelRecipe} from "@/contracts/voxel";
import {digest} from "@/server/generation/engines/review/evidence";
import {localSession} from "@/server/generation/engines/review/local-candidate";

for(const [kind,folder,width] of [["pixel","q06-v2-P01",32],["frame","q05-v5-A03",64],
  ["tile","q06-v1-T02",32],["voxel","q04-v2-C02",32]] as const){
  const path="artifacts/qa/quality-v1/"+folder+"/";
  const file=kind==="voxel"?"0.zip":"0.png";
  const bytes=await Bun.file(path+file).bytes();
  const rec=await Bun.file(path+"metrics.json").json();
  assert(digest(bytes)===rec.files[file]);
  let pixels:Uint8Array;
  if(kind==="voxel"){
    const raw=readZip(bytes).read("recipe.json");
    pixels=Buffer.from(VoxelRecipe.parse(JSON.parse(Buffer.from(raw).toString())).slices!,"base64");
  }else{
    const {data,info}=await sharp(bytes,{limitInputPixels:4194304}).ensureAlpha().raw().toBuffer({resolveWithObject:true});
    const palette=new Map<number,number>();
    const cols=info.width/width;
    assert(Number.isInteger(cols));
    pixels=new Uint8Array(data.length/4);
    for(let j=0;j<pixels.length;j++){
      const z=Math.floor(j/width/width),x=j%width,y=Math.floor(j/width)%width;
      const offset=((Math.floor(z/cols)*width+y)*info.width+(z%cols)*width+x)*4;
      if(!data[offset+3])continue;
      const c=data.readUInt32BE(offset);
      if(!palette.has(c))palette.set(c,palette.size+1);
      pixels[j]=palette.get(c)!;
    }
  }
  const planes=pixels.length/(width*width);
  const index=pixels.findIndex(c=>c>0);
  assert(index>=0&&pixels.includes(2));
  const from=pixels[index]!,to=from===1?2:1,z=Math.floor(index/width/width);
  const hash=digest(pixels);
  const session=localSession(()=>({project:"local",revision:folder,width,height:width,kind,planes,pixels,paletteSize:255}),1);
  const result=session.preview({key:"check",project:"local",revision:folder,hash,
    selection:{kind,x:index%width,y:Math.floor(index/width)%width,width:1,height:1,first:z,last:z,from,to}},new AbortController().signal);
  assert(result.changed===1&&result.pixels[index]===to);
  result.pixels[index]=from;
  assert(digest(result.pixels)===hash&&digest(pixels)===hash);
  console.log(kind,planes,index,hash.slice(0,12),result.hash.slice(0,12));
}
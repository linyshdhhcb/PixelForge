import sharp from "sharp";
import {digest} from "@/server/generation/engines/review/evidence";
import {verifyViews} from "@/server/generation/engines/identity/multiview";
const root="artifacts/multiview/";
for(const name of ["yimu-xiantian","gangtie-yujin","shenyuan-mojian"]){
 const {code,views,candidate,sheet}=await Bun.file(root+name+".json").json();
 const bytes=await Bun.file(root+name+"-candidate.png").bytes();
 if(!verifyViews({code,views},code,["E","S","W","N"]).accepted ||
  digest(bytes)!==candidate || digest(await Bun.file(root+name+"-proof.png").bytes())!==sheet)throw Error("Unverified strip "+name);
 const {data,info:{width,height}}=await sharp(bytes).ensureAlpha().raw().toBuffer({resolveWithObject:true});
 const rects=[];
 for(let k=0;k<4;k++){
  let l=width,r=0,t=height,b=0;
  for(let y=0;y<height;y++)for(let x=Math.round(width*k/4);x<Math.round(width*(k+1)/4);x++){
   if(data[(y*width+x)*4+3]!<150)continue;
   l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);
  }
  if(r<=l||b<=t)throw Error("Empty turn");
  rects.push([l,t,r-l+1,b-t+1]);
 }
 console.log(name,JSON.stringify(rects));
 await Bun.write("demos/"+(name==="shenyuan-mojian"?"demo-03":name)+"/assets/turns-v7.png",bytes);
}

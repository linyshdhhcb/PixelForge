import sharp from "sharp";
import {reviewViews} from "@/server/generation/engines/identity/multiview";
const root="artifacts/multiview/";

const names=["yimu-xiantian","gangtie-yujin","shenyuan-mojian"];
const subjects=["Cultivator with topknot, gold hairpin and teal white robe, unarmed.",
 "Orange white mech with cyan visor and rotary cannon. Original torso aims independently, evaluate candidate as whole-body turns.",
 "Closed winged helmet, gold trimmed armor, blue cape. Sword and golden orb. Side views may be mirrored."];
for(const [i,name] of names.entries()){
 if(process.argv[2] && process.argv[2]!==name)continue;
 const override=Bun.file(root+name+"-strip.png");
 const file=await override.exists()?override:Bun.file("demos/"+(i===2?"demo-03":name)+"/assets/turns-v7.png");
 const row=await file.bytes();
 const {hasAlpha}=await sharp(row).metadata();
 if(!hasAlpha)throw Error("Transparent atlas required");
 const anchor=await sharp("artifacts/qa/"+name+"-after.png").extract({left:0,top:0,width:960,height:160}).png().toBuffer();
 const {proof,sheet}=await reviewViews(anchor,row,["E","S","W","N"],subjects[i]!,
   {codexPath:"codex"},"data",new AbortController().signal);
 await Bun.write(root+name+"-candidate.png",row);
 if(!proof.accepted)process.exitCode=1;
 await Bun.write(root+name+".json",JSON.stringify(proof,null,2));
 await Bun.write(root+name+"-proof.png",sheet);
 console.log(name,proof.accepted,proof.views.filter(v=>!v.weapon||!v.face||!v.costume||!v.facing));
}


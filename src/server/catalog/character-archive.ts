import sharp from "sharp";
import type {AssetSpec} from "@/contracts/asset-plan";
import {writeZip,type ZipInput} from "@/lib/zip";
import {drawCharacter,type CharacterPlane} from "../generation/engines/identity/render";
import {Recipe,requireIdentity as check} from "../generation/engines/identity/contract";
import {approved} from "../generation/engines/derived";
import {getRevision} from "./assets";
import type {Studio} from "../studio";

export async function characterArchive(studio:Studio,project:string,id:string){
 const rev=getRevision(studio.db,project,id);
 const spec=(rev.technicalReport as {spec?:AssetSpec}|null)?.spec;
 const file=rev.files.find(f=>f.fileKey==="metadata"&&f.mime==="application/json");
 check(spec?.character&&file&&file.bytes<=2097152,"This revision has no editable character layers.");
 const source=approved(studio,project,id);
 check(await studio.blobs.verify(file.sha256)&&await studio.blobs.verify(source.sha256),"Invalid character source");
 const meta=JSON.parse(new TextDecoder().decode(await studio.blobs.read(file.sha256)));
 const recipe=Recipe.safeParse(meta.character);
 check(recipe.success&&recipe.data.namespace===spec.character.namespace,"Missing character recipe");
 const planes:CharacterPlane[]=[];
 const graphic=drawCharacter(recipe.data,spec,undefined,undefined,planes);
 const {width,height}=graphic;
 const frames=graphic.preview?.frames;
 check(frames?.length===recipe.data.poses.length,"Missing frame map");
 const original=await sharp(await studio.blobs.read(source.sha256)).ensureAlpha().raw().toBuffer();
 const composite=Buffer.alloc(width*height*4);
 const entries:ZipInput[]=[];
 const layers=[];
 for(const [index,plane] of planes.entries()){
   const data=Buffer.alloc(composite.length);
   for(const [t,frame] of frames.entries()){
     const [x,y]=frame.rect;
     const src=plane.frames[t]!;
     for(let i=0;i<4096;i++){
       if(!src[i*4+3])continue;
       const offset=((y+(i>>6))*width+x+(i&63))*4;
       data.set(src.subarray(i*4,i*4+4),offset);
       composite.set(data.subarray(offset,offset+4),offset);
     }
   }
   const path="layer-"+String(index).padStart(2,"0")+".png";
   const bytes=await sharp(data,{raw:{width,height,channels:4}}).png().toBuffer();
   entries.push({path,bytes,compress:false});
   layers.push({path,part:plane.part,role:plane.role});
 }
 check(original.equals(composite),"Recomposed layers differ from the approved image.");
 const manifest={version:1,revision:id,sha256:source.sha256,identity:recipe.data.identity,direction:recipe.data.direction,
   action:recipe.data.action,pivot:recipe.data.pivot,playback:spec.variant.playback,frames,order:"back-to-front",layers};
 entries.push({path:"manifest.json",bytes:Buffer.from(JSON.stringify(manifest,null,2)),compress:true});
 const archive=Buffer.from(writeZip(entries,new Date("2026-01-01T00:00:00Z")));
 // Encoding yields to the event loop. The revision may have been superseded.
 check(approved(studio,project,id).sha256===source.sha256,"Character source changed during export.");
 return archive;
}

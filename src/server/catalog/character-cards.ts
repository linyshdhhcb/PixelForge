import {Recipe} from "../generation/engines/identity/contract";
import type {Studio} from "../studio";
import type {ApprovedMotion,CharacterCard} from "@/domain/production/motion-set";
import {getRevision} from "./assets";

// Resolve one verified layer manifest per identity. Legacy raster-only clips
// remain playable even when no character description is available.
export async function characterCards(studio:Studio,project:string,clips:ApprovedMotion[]){
 const result=new Map<string,CharacterCard>();
 for(const item of clips){
   if(!item.revisionId)continue;
   let card=result.get(item.identity);
   if(!card){
     const revision=getRevision(studio.db,project,item.revisionId);
     const file=revision.files.find(f=>f.fileKey==="metadata"&&f.mime==="application/json");
     if(!file||file.bytes>2097152)continue;
     let raw;
     try{raw=JSON.parse(new TextDecoder().decode(await studio.blobs.read(file.sha256)))}catch{continue}
     const parsed=Recipe.safeParse(raw?.character);
     if(!parsed.success)continue;
     const r=parsed.data;
     if(item.identity.split(" · ")[0]!==r.namespace)continue;
     card={identity:item.identity,name:item.displayName??"NPC",root:r.rootRevision??revision.id,
       height:r.height,hand:r.body.handedness,costume:r.wardrobe,
       features:r.body.features.filter(f=>["garment","mark","gear"].includes(f.role))
         .map(f=>({part:f.part,role:f.role,description:f.description,side:f.side})),sources:[]};
     result.set(item.identity,card);
   }
   card.sources.push({action:item.clip.action,direction:item.clip.direction,revision:item.revisionId,fileId:item.fileId});
 }
 return [...result.values()];
}

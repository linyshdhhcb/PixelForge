import {Recipe} from "../generation/engines/identity/contract";
import type {Studio} from "../studio";
import type {ApprovedMotion,CharacterCard} from "@/domain/production/motion-set";

// Resolve one verified layer manifest per identity. Legacy raster-only clips
// remain playable even when no character description is available.
export async function characterCards(studio:Studio,project:string,clips:ApprovedMotion[]){
 const result=new Map<string,CharacterCard>();
 if(!clips.length)return [];
 const metadata=studio.db.all<{id:string;sha256:string}>(`
   SELECT f.revision_id AS id, b.sha256
   FROM revision_files f JOIN blobs b ON b.sha256=f.blob_sha256
   WHERE f.project_id=:project AND f.revision_id IN (SELECT value FROM json_each(:ids))
     AND f.file_key='metadata' AND b.mime='application/json' AND b.bytes<=2097152`,
   {project,ids:JSON.stringify(clips.map(c=>c.revisionId))});
 const files=new Map(metadata.map(row=>[row.id,row.sha256]));
 for(const item of clips){
   if(!item.revisionId)continue;
   let card=result.get(item.identity);
   if(!card){
     const sha256=files.get(item.revisionId);
     if(!sha256)continue;
     let raw;
     try{raw=JSON.parse(new TextDecoder().decode(await studio.blobs.read(sha256)))}catch{continue}
     const parsed=Recipe.safeParse(raw?.character);
     if(!parsed.success)continue;
     const r=parsed.data;
     if(item.identity.split(" · ")[0]!==r.namespace)continue;
     card={identity:item.identity,name:item.displayName??"NPC",root:r.rootRevision??item.revisionId,
       height:r.height,hand:r.body.handedness,costume:r.wardrobe,
       features:r.body.features.filter(f=>["garment","mark","gear"].includes(f.role))
         .map(f=>({part:f.part,role:f.role,description:f.description,side:f.side})),sources:[]};
     result.set(item.identity,card);
   }
   card.sources.push({action:item.clip.action,direction:item.clip.direction,revision:item.revisionId,fileId:item.fileId});
 }
 return [...result.values()];
}

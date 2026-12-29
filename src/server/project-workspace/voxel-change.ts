import {z} from "zod";
import {decode} from "fast-png";
import {rasterIR} from "@/contracts/asset-ir";
import {GridPoint,Id} from "@/contracts/common";
import {ItemPayload} from "@/contracts/vfx-item";
import {pixelMetrics} from "@/lib/media/pixel-metrics";
import {VOXEL_FILES,type VoxelRecipe} from "@/contracts/voxel";
import {sha256Hex} from "@/domain/manifest/verify-files";
import {canonicalDigest} from "@/domain/canonical-json";
import {getBlob,publishRevision,type PublishFile} from "../catalog/catalog";
import {DomainFailure} from "../errors";
import {voxelInventory,validateVoxelInventory} from "../export/voxel-package";
import {renderVoxels} from "../generation/engines/voxel/render";
import type {WorkerDeps} from "../jobs/context";
import {sourceFor,sourceEdges} from "./workspace-revisions";

const pair=z.tuple([z.int().positive(),z.int().positive()]);
export const VoxelChange=z.strictObject({
 sourceRevisionId:Id,proof:z.string().regex(/^[a-f0-9]{64}$/).optional(),
 operation:z.discriminatedUnion("kind",[
   z.strictObject({kind:z.literal("mirror")}),
   z.strictObject({kind:z.literal("slice"),layer:z.int().positive(),
     cells:z.array(z.tuple([z.int().min(0).max(1023),z.int().min(0).max(255)])).min(1).max(1024)}),
   z.strictObject({kind:z.literal("color"),layers:pair,map:z.array(pair).min(1).max(64)})
 ])
});
type Change=z.infer<typeof VoxelChange>;
function invalid():never{throw new DomainFailure("validation_failed","Cannot reproduce this source or change this selection.")}
export function transformSlices(recipe:VoxelRecipe,op:Change["operation"]){
 if(!recipe.slices||recipe.version!=="voxel-recipe/3")invalid();
 const raw=Buffer.from(recipe.slices,"base64");
 const next=Buffer.from(raw);
 if(op.kind==="mirror"){
   for(let i=0;i<raw.length;i++)next[i]=raw[i^31]!;
 }else if(op.kind==="slice"){
   if(!Number.isInteger(op.layer)||op.layer<1||op.layer>raw.length/1024||raw.length%1024)invalid();
   const seen=new Set<number>();
   for(const [offset,index] of op.cells){
     if(!Number.isInteger(offset)||offset<0||offset>=1024||seen.has(offset)||
       !Number.isInteger(index)||index<0||index>recipe.palette.length)invalid();
     seen.add(offset);
     next[(op.layer-1)*1024+offset]=index;
   }
   if(!next.some(Boolean))invalid();
 }else{
   const [first,last]=op.layers;
   if(first>last||last>raw.length/1024||first<1)invalid();
   const colors=new Map(op.map);
   if(colors.size!==op.map.length||op.map.some(([from,to])=>from>recipe.palette.length||to>recipe.palette.length||!from||!to))invalid();
   for(let i=(first-1)*1024;i<last*1024;i++)next[i]=colors.get(raw[i]!)??raw[i]!;
 }
 let changed=0;
 for(let i=0;i<raw.length;i++)if(next[i]!==raw[i])changed++;
 if(!changed)invalid();
 return {recipe:{...recipe,slices:next.toString("base64")},changed};
}
const pending=new Set<string>();

function updatedReference(payload:unknown,cover:Uint8Array,size:number,anchor:unknown){
 const item=ItemPayload.safeParse(payload),pivot=GridPoint.safeParse(anchor);
 if(!item.success||!pivot.success||item.data.representations.length!==1)invalid();
 item.data.representations[0]!.pivot=pivot.data;
 const {visible,distinctColors}=pixelMetrics(decode(cover));
 const raster=rasterIR({width:size,height:size,pivot:pivot.data},sha256Hex(cover));
 return {payload:item.data,report:{raster,foreground:visible,paletteColors:distinctColors}};
}

export async function voxelChange(studio:WorkerDeps,project:string,asset:string,input:Change){
 if(pending.has(asset)||pending.size>=2)throw new DomainFailure("revision_conflict","Model busy.");
 pending.add(asset);
 try{
   const {db,blobs}=studio;
   const source=sourceFor(db,project,asset,input.sourceRevisionId);
   const entries=voxelInventory(source);
   const report=source.technicalReport as {recipe:VoxelRecipe;spec:{size:64|128};referencePlan?:unknown;referenceRootId?:string};
   const original=await renderVoxels(report.recipe,report.spec.size);
   for(const {file,kind} of entries){
     if(!await blobs.verify(file.sha256)||sha256Hex(original.files[kind])!==file.sha256)invalid();
   }
   const {recipe,changed}=transformSlices(report.recipe,input.operation);
   const {files,metadata}=await renderVoxels(recipe,report.spec.size);
   const proof=canonicalDigest({source:source.id,operation:input.operation,vox:sha256Hex(files.vox)});
   if(!input.proof)return {canAdopt:true,changed,proof,preview:Buffer.from(files.atlas).toString("base64")};
   if(proof!==input.proof)invalid();
   // Only the initial local candidate is reviewed against its source. Edits use the normal revision workflow.
   const {referencePlan: _plan,...inherited}=report;
   if(source.origin==="local_process")inherited.referenceRootId=source.id;
   const reference=inherited.referenceRootId?updatedReference(source.payload,files.cover,report.spec.size,metadata.anchor):null;
   const written:PublishFile[]=[];
   try{
     for(const {file,kind} of entries){
       const blob=getBlob(db,file.sha256)!;
       const output=await blobs.putBytes(files[kind]);
       written.push({fileKey:VOXEL_FILES[kind].key,role:file.role,idx:0,blob:{...blob,...output}});
     }
     return db.transaction(()=>{
       sourceFor(db,project,asset,source.id);
       const revision=publishRevision(db,studio.clock,{projectId:project,assetId:asset,predecessorId:source.id,
        payload:reference?.payload??source.payload,styleRevisionId:source.styleRevisionId,origin:"edit",files:written,
        edges:sourceEdges(db,project,source.id),technicalReport:{...inherited,...reference?.report,recipe,recipeKey:canonicalDigest(recipe),
          voxelDigests:Object.fromEntries(written.map(x=>[x.fileKey,x.blob.sha256])),
          workspaceEdit:{version:1,sourceRevisionId:source.id,machinePassed:true,strategy:"voxel-selection",operation:input.operation,changed}}});
       validateVoxelInventory(revision);
       return {id:revision.id};
     });
   }catch(error){
     for(const f of written)if(!getBlob(db,f.blob.sha256))db.run("INSERT OR IGNORE INTO project_file_cleanup VALUES ('blob',:key)",{key:f.blob.sha256});
     throw error;
   }
 }finally{pending.delete(asset)}
}

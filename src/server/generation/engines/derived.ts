import {DomainFailure} from "../../errors";
import type {HandlerContext} from "../../jobs/context";
import type {Studio} from "../../studio";
import {createAsset,getAsset,getRevision,publishRevision,type PublishFile} from "../../catalog/assets";
import {getProject,getStyleRevision} from "../../catalog/projects";
import {hasBlockedMaterialLicense} from "../../catalog/library";
import {rasterIR,type Graphic} from "@/contracts/asset-ir";
import {canonicalDigest} from "@/domain/canonical-json";
import {digest} from "./review/evidence";
import {auditPng} from "@/lib/media/raster-audit";
import {readPngInfo} from "@/lib/media/png";
import type {AssetEngine} from "./engine-sdk";

export function projectStyle(s:Studio,project:string){
  const id=getProject(s.db,project).activeStyleRevisionId;
  if(!id)throw Error("Missing style");
  return getStyleRevision(s.db,project,id);
}
export function approved(s:Studio,project:string,id:string){
  const r=getRevision(s.db,project,id),a=getAsset(s.db,project,r.assetId);
  const file=r.files.find(f=>f.fileKey==="prop"&&f.mime==="image/png")??r.files.find(f=>f.mime==="image/png");
  if(!file||a.archivedAt||a.approvedRevisionId!==id||r.status!=="approved"||hasBlockedMaterialLicense(r.technicalReport))
    throw new DomainFailure("validation_failed","Expected licensed current approved PNG");
  return file;
}
export async function readSource(s:Studio,project:string,id:string){
  const f=approved(s,project,id);
  const bytes=await s.blobs.read(f.sha256);
  if(!readPngInfo(bytes)||digest(bytes)!==f.sha256)throw Error("Invalid source");
  return bytes;
}
export async function inspectRaster(png:Uint8Array):Promise<Graphic>{
  const a=await auditPng(png);
  if(a.issues.length)throw Error(a.issues.join(","));
  return {width:a.width,height:a.height,foreground:a.visible,paletteColors:a.distinctColors,
    pivot:[Math.floor(a.width/2),a.height-1],png};
}
export const inspect:AssetEngine["inspect"]=g=>{
  if(!g.foreground)throw Error("Empty output");
  return {foreground:g.foreground,paletteColors:g.paletteColors};
};
export async function derive(s:Studio,projectId:string,name:string,styleRevisionId:string,inputs:string[],
  engine:AssetEngine,recipe:unknown,source?:{format:string;mime:string;bytes:Uint8Array},worker?:HandlerContext){
  const {db,clock}=s;
  const {payload}=getStyleRevision(db,projectId,styleRevisionId);
  const output=await engine.generate(recipe,{key:"derived",name,description:name,profile:"prop",form:"still",
    size:32,palette:{policy:"strict",colors:payload.palette.colors.map(c=>c.hex)},variant:{key:"base",label:name}},
    {workDir:s.config.paths.staging,signal:worker?AbortSignal.any([worker.signal,AbortSignal.timeout(30000)]):AbortSignal.timeout(30000),dependencies:[],
    readDependency:async id=>{if(!inputs.includes(id))throw Error("Unauthorized input");return readSource(s,projectId,id)}});
  const metrics=engine.inspect(output);
  const {width,height,pivot}=output;
  const {sha256,bytes}=await s.blobs.putBytes(output.png);
  const files:PublishFile[]=[{fileKey:"prop",role:"normalized",idx:0,
    blob:{sha256,bytes,mime:"image/png",modality:"raster",metadata:{width,height}}}];
  if(source){
    const saved=await s.blobs.putBytes(source.bytes);
    files.push({fileKey:source.format+"-source",role:"editable-source",idx:0,blob:{sha256:saved.sha256,bytes:saved.bytes,
      mime:source.mime,modality:"data",metadata:{format:source.format}}});
  }
  const publish=()=>{
    if(projectStyle(s,projectId).id!==styleRevisionId)throw Error("Style changed");
    inputs.forEach(id=>approved(s,projectId,id));
    const asset=createAsset(db,clock,{projectId,family:output.catalog?.family??"item",kind:output.catalog?.kind??"misc",name});
    return publishRevision(db,clock,{projectId,assetId:asset.id,styleRevisionId,origin:"local_process",files,jobAttemptId:worker?.attempt.id,
      edges:inputs.map((toRevisionId,ordinal)=>({toRevisionId,role:"production-input",ordinal,runtime:false})),
      technicalReport:{engine:engine.id,engineVersion:engine.version,recipe,recipeKey:canonicalDigest(recipe),
        ...metrics,raster:rasterIR(output,sha256),metadata:output.metadata},
      payload:output.catalog?.payload??{itemKey:"derived-"+sha256.slice(0,16),representations:[{role:"world",state:"default",fileId:"prop",
        rect:[0,0,width,height],logicalSize:[width,height],sourceOffset:[0,0],pivot}]}});
  };
  if(!worker)return db.transaction(publish);
  worker.checkpoint();
  worker.queue.setStage(worker.attempt,"publish");
  return db.transaction(()=>{
    const revision=publish();
    worker.queue.succeed(worker.attempt,()=>({candidate:{assetId:revision.assetId,revisionId:revision.id,
      fileId:revision.files.find(f=>f.fileKey==="prop")!.id}}));
    return revision;
  });
}

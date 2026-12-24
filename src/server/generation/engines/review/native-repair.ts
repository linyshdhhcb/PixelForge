import type {Studio} from "../../../studio";
import type {HandlerContext} from "../../../jobs/context";
import {getRevision,getAsset} from "../../../catalog/assets";
import {lookupAssetPlan} from "../../planning/asset-harness";
import {AsepriteGeometryRecipe} from "../aseprite/geometry-recipe";
import {compileAsepriteGeometry} from "../aseprite/geometry-compile";
import {asepriteExecutable} from "../aseprite/runtime";
import {renderNativeDrawing} from "../aseprite/render";
import {askReviewer} from "../aseprite/visual-review";
import {selectVisualPatch} from "../aseprite/visual-patch";
import {reviewPixelDraft} from "../pixelbolt/pixel-art-review";
import {lockedEngine} from "../registry";
import {comparison,digest} from "./evidence";
import {interactiveReview,repairSource,type RepairProof} from "./repair";
import {rasterIR} from "@/contracts/asset-ir";

export function manualSource(s:Studio,project:string,id:string,settings=interactiveReview()){
  const rev=getRevision(s.db,project,id);
  const report=rev.technicalReport as {planId:string;slotId:string;recipe?:{type?:string}};
  if(report?.recipe?.type!=="aseprite/2")return {...repairSource(s,project,id,settings),native:false as const};
  const {reviewer}=settings;
  if(!settings.engines.includes("aseprite")||!reviewer||!asepriteExecutable()||
     rev.status!=="approved"||getAsset(s.db,project,rev.assetId).approvedRevisionId!==id||
     s.db.get("SELECT id FROM asset_revisions WHERE predecessor_id=:id AND asset_id=:asset",{id,asset:rev.assetId}))
    throw Error("Unavailable Aseprite source");
  const {plan}=lookupAssetPlan(s.db,project,report.planId);
  const slot=plan.slots.find(x=>x.id===report.slotId);
  const pinned=slot?.engine;
  if(!slot||!pinned||pinned.id!=="aseprite"||slot.spec.profile!=="prop"||slot.spec.form!=="still"||
    slot.dependencies.length||slot.spec.styleGuide?.references.length||!lockedEngine(pinned,slot.spec))
    throw Error("Unsupported native source");
  const input=AsepriteGeometryRecipe.parse(report.recipe);
  return {native:true as const,slot,pinned,rev,report,reviewer,input};
}

export async function nativePreview(ctx:HandlerContext,src:Extract<ReturnType<typeof manualSource>,{native:true}>,
  authorize:()=>void,infer=askReviewer){
  const {slot,rev,report,reviewer,input,pinned}=src;
  const {spec}=slot;
  const projectId=ctx.job.project_id;
  const source=rev.files.find(f=>f.fileKey==="prop")?.sha256;
  const render=(drawing:typeof input.drawing)=>renderNativeDrawing(compileAsepriteGeometry(drawing,spec,true),spec,
    ctx.workDir,ctx.signal,input.runtimeVersion);
  const first=await render(input.drawing);
  if(!source||digest(first.graphic.png)!==source||digest(await ctx.blobs.read(source))!==source)
    throw Error("Native source changed");
  manualSource(ctx,projectId,rev.id);
  authorize();
  const review=await infer(reviewer,input.drawing,first,spec,ctx.signal,ctx.config.paths.dataDir);
  ctx.checkpoint();
  const patch=selectVisualPatch(input.drawing,review,spec,1);
  if(!patch)throw Error("No verified improvement: no_change");
  const after=await render(patch.drawing);
  const g=after.graphic;
  const key=digest(g.png);
  const file=g.sourceFiles?.find(f=>f.format==="aseprite");
  const score=(v:typeof first)=>reviewPixelDraft(v.previewPixels,spec.size).score;
  if(!file||key===source||score(after)<score(first)||g.foreground<first.graphic.foreground*.8)
    throw Error("No verified improvement: protected");
  const recipe={...input,drawing:patch.drawing,visualReview:{status:"applied",edits:patch.edits,findings:patch.findings}};
  const proof:RepairProof={revisionId:rev.id,key,source,png:Buffer.from(g.png).toString("base64"),
    native:Buffer.from(file.bytes).toString("base64"),
    candidate:{projectId,assetId:rev.assetId,predecessorId:rev.id,styleRevisionId:rev.styleRevisionId,origin:"edit",payload:rev.payload,
      edges:[{toRevisionId:rev.id,role:"repair-source",ordinal:0,runtime:false}],
      technicalReport:{planId:report.planId,slotId:slot.id,spec,recipe,source,engineVersion:pinned.version,
        raster:rasterIR(g,key),foreground:g.foreground,paletteColors:g.paletteColors},
      files:[{fileKey:"prop",role:"normalized",idx:0,blob:{sha256:key,bytes:g.png.length,mime:"image/png",
        modality:"raster",metadata:{width:g.width,height:g.height}}},
        {fileKey:"aseprite-source",role:"editable-source",idx:0,blob:{sha256:digest(file.bytes),bytes:file.bytes.length,
          mime:"application/octet-stream",modality:"data",metadata:{format:"aseprite"}}}]}};
  return {proof,source,key,comparison:await comparison(first.graphic,g,spec.size)};
}

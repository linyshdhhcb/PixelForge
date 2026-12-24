import type { Studio } from "../../../studio";
import { type PublishRevisionInput, getRevision, getAsset, publishRevision } from "../../../catalog/assets";
import { reviewOptions } from "../../../runtime-settings";
import { lookupAssetPlan } from "../../planning/asset-harness";
import { lockedEngine } from "../registry";
import { digest, draftSchema } from "./evidence";
import { reviewOnce } from "./service";
import type { Ask } from "./codex";
import { rasterIR } from "@/contracts/asset-ir";

// Explicit, budgeted homepage reviews only. Do not enable review for normal generation.
export function interactiveReview(){
  const options=reviewOptions();
  if(process.env.PIXELFORGE_VISUAL_REVIEW_ENGINES!==undefined ||
    process.env.PIXELFORGE_VISUAL_REVIEW_CODEX_PATH!==undefined)return options;
  const codexPath=Bun.which("codex");
  return codexPath?{engines:["pixelbolt","aseprite"],reviewer:{codexPath}}:options;
}
export function repairSource(s:Studio,projectId:string,revisionId:string,settings=reviewOptions()){
  const { db } = s;
  const rev = getRevision(db, projectId, revisionId);
  const { assetId, styleRevisionId } = rev;
  function guard() {

    if (getAsset(db, projectId, assetId).approvedRevisionId !== revisionId ||
        db.get("SELECT id FROM asset_revisions WHERE predecessor_id=:id AND asset_id=:asset", {id: revisionId, asset: assetId}))
      throw Error("Stale revision or existing successor");
  }
  guard();
  const report = rev.technicalReport as {planId:string; slotId:string; recipe:Record<string,unknown>};
  if(!report?.planId || !report.recipe)throw Error("No replayable recipe");
  const {plan} = lookupAssetPlan(db,projectId,report.planId);
  const slot = plan.slots.find(x=>x.id===report.slotId);
  const choice = slot?.engine;
  if (!slot || !choice || choice.id !== "pixelbolt" || !choice.stillArt || slot.spec.profile !== "prop" ||
    slot.spec.form !== "still" || choice.stillArt.references.length ||
    slot.spec.styleGuide?.references.length || !settings.engines.includes(choice.id) || !settings.reviewer) throw Error("Requires one authorized review of a standalone PixelBolt prop");
  const {visualCheck, ...rest} = choice;
  const pinned = {...rest, version: visualCheck?.baseVersion ?? choice.version};
  const engine = lockedEngine(pinned,slot.spec);
  if (!engine) throw Error("Missing pinned engine");
  const {visualAudit, ...recipe} = report.recipe;
  const input = draftSchema.parse(recipe);
  return {engine,slot,pinned,input,guard,rev,report,reviewer:settings.reviewer};
}

export async function previewRepair(s: Studio, projectId: string, revisionId: string,
  budget: number, signal: AbortSignal, infer?: Ask,settings=reviewOptions()) {
  signal.throwIfAborted();
  if(budget!==1)throw Error("Authorize one review");
  const {engine,slot,pinned,input,guard,rev,report,reviewer}=repairSource(s,projectId,revisionId,settings);
  const {assetId,styleRevisionId}=rev;
  const context = { signal, dataDir:s.config.paths.dataDir };
  const render = async (d:typeof input)=>engine.generate(d,slot.spec,{ ...context, dependencies:[],
    workDir:s.config.paths.staging, readDependency:async()=>{throw Error("External reference");} });
  const first = await render(input);
  const source = rev.files.find(f=>f.fileKey==="prop")?.sha256;
  if (!source || digest(first.png)!==source || digest(await s.blobs.read(source))!==source) throw Error("Source changed");
  guard();
  const {receipt,image} = await reviewOnce(input, first, slot.spec, pinned.version, reviewer, context,
    {render,validate:g=>engine.inspect(g),checkpoint:()=>{}},infer);
  const audit = receipt.visualAudit;
  if (audit.status!=="applied" || !audit.verification || !audit.comparison || audit.adopted===source)
    throw Error("No verified improvement: "+audit.reason);
  const key = audit.adopted;
  const width=slot.spec.size;
  const candidate:PublishRevisionInput={projectId,assetId,styleRevisionId,predecessorId:revisionId,origin:"edit",
          payload:rev.payload,edges:[{toRevisionId:revisionId,role:"repair-source",ordinal:0,runtime:false}],
          technicalReport:{planId:report.planId,slotId:slot.id,spec:slot.spec,recipe:receipt,source,revisionId,
            engineVersion:pinned.version,foreground:image.foreground,paletteColors:image.paletteColors,
            raster:rasterIR({width,height:width,pivot:image.pivot},key)},
          files:[{fileKey:"prop",role:"normalized",idx:0,blob:{sha256:key,bytes:image.png.length,
            modality:"raster",mime:"image/png",metadata:{width,height:width}}}]};
  const proof={revisionId,source,key,candidate,png:Buffer.from(image.png).toString("base64")};
  return {revisionId,source,key,decision:audit.decision,comparison:audit.comparison,remainingCalls:0,proof,
    submit:(expected:string)=>saveProof(s,projectId,proof,expected,signal)};
}

export type RepairProof={revisionId:string;source:string;key:string;candidate:PublishRevisionInput;png:string;native?:string};

// Only called with server-owned worker data. HTTP clients supply a job ID and digest.
export async function saveProof(s:Studio,projectId:string,proof:RepairProof,expected:string,signal?:AbortSignal){
  const {revisionId,source,key,candidate}=proof;
  const bytes=Buffer.from(proof.png,"base64");
  if(expected!==key || candidate.projectId!==projectId || digest(bytes)!==key ||
    digest(await s.blobs.read(source))!==source)throw Error("Digest mismatch");
  if(proof.native){
    const native=Buffer.from(proof.native,"base64");
    if(digest(native)!==candidate.files.find(f=>f.fileKey==="aseprite-source")?.blob.sha256)throw Error("Native source changed");
    await s.blobs.putBytes(native);
  }
  await s.blobs.putBytes(bytes);
  return s.db.transaction(()=>{
    signal?.throwIfAborted();
    const {assetId}=candidate;
    if(getAsset(s.db,projectId,assetId).approvedRevisionId!==revisionId ||
      s.db.get("SELECT id FROM asset_revisions WHERE predecessor_id=:id AND asset_id=:asset",{id:revisionId,asset:assetId}))
      throw Error("Stale revision or existing successor");
    return publishRevision(s.db,s.clock,candidate);
  });
}

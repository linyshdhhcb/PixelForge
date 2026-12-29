import { registerProjectBytes } from "../catalog/project-removal";
import {chainSource,checkSource,type Seal,unsupported} from "./revision-chain";
import {readArt} from "./revision-art";
import {executeEdit} from "./execute-edit";
import sharp from "sharp";
import { z } from "zod";
import { activePlannerModel, runPlanner } from "@/agent/pi-session";
import type { PreviewFrame, SlotOutput } from "@/contracts/asset-plan";
import { HexColor, Id, Rect } from "@/contracts/common";
import type { RevisionPlanInput } from "@/contracts/project-workspace";
import { canonicalDigest } from "@/domain/canonical-json";
import { getAsset, getBlob, getRevision, getStyleRevision, publishRevision, type PublishFile } from "../catalog/catalog";
import { hasBlockedMaterialLicense } from "../catalog/library";
import type { Db } from "../db/connection";
import { DomainFailure } from "../errors";
import type { HandlerContext, WorkerDeps } from "../jobs/context";
import { observe } from "../observability";
import { executionById, freezeExecution } from "../runtime-settings";
import { iso, newId, parseJson } from "../util";

const PIXEL_LIMIT = 4_194_304;
const PlanRequest = z.strictObject({ type: z.literal("workspace-revision/1"), revisionPlanId: Id });
const PaletteEdit = z.strictObject({
  changes: z.array(z.strictObject({ from: HexColor, to: HexColor })).min(1).max(16),
  summary: z.string().trim().min(1).max(240),
});
const AnimationFrames = z.array(z.object({ name: z.string(), rect: Rect, durationMs: z.number().positive() })).min(1);

type Snapshot = RevisionPlanInput & {
  imageFileId: string;
  sourceHash: string;
  width: number;
  height: number;
  regions: PreviewFrame["rect"][];
  frameCount: number;
  direction?: string;
  action?: string;
  allowedColors: string[] | null;
  dependencyIds: string[];
  modelRuns: 1;
  seal?: Seal;
};

type RevisionPlanRow = {
  id: string; project_id: string; asset_id: string; source_revision_id: string;
  candidate_revision_id: string | null; execution_id: string; digest: string;
  snapshot_json: string; job_id: string | null; created_at: string;
};

export function availableImage(revision: ReturnType<typeof getRevision>) {
  const rasters = revision.files.filter(file => file.mime.startsWith("image/"));
  const frame = rasters.find(file => file.role === "normalized") ?? rasters[0];
  if (!frame || frame.mime !== "image/png" || rasters.length !== 1) {
    throw new DomainFailure("capability_missing", "Local pixel revisions require one editable PNG or animation atlas.");
  }
  const { width, height } = frame.metadata;
  if (typeof width !== "number" || typeof height !== "number" || width <= 0 || height <= 0 || width * height > PIXEL_LIMIT) {
    throw new DomainFailure("validation_failed", "The source PNG has invalid dimensions.");
  }
  return { frame, width, height };
}

export function sourceFor(db: Db, projectId: string, assetId: string, revisionId: string) {
  const asset = getAsset(db, projectId, assetId);
  const revision = getRevision(db, projectId, revisionId);
  if (revision.assetId !== assetId) throw new DomainFailure("not_found", "The source revision is not part of this asset.");
  if (asset.archivedAt || asset.approvedRevisionId !== revision.id) {
    throw new DomainFailure("revision_conflict", "The source is no longer the active revision.");
  }
  if (hasBlockedMaterialLicense(revision.technicalReport)) {
    throw new DomainFailure("validation_failed", "Resolve the material license before editing.");
  }
  return revision;
}

export function outputFor(db: Db, projectId: string, revision: ReturnType<typeof getRevision>) {
  const rows = db.get<{ output_json: string }>("SELECT output_json FROM asset_plan_outputs WHERE project_id = :p AND revision_id = :r LIMIT 1",
    { p: projectId, r: revision.id });
  const prior = (revision.technicalReport as { workspaceEdit?: { output?: SlotOutput } } | null)?.workspaceEdit?.output;
  return prior ?? parseJson<SlotOutput>(rows?.output_json);
}

export function sourceEdges(db: Db, projectId: string, revisionId: string) {
  return db.all<{ toRevisionId: string; role: string; ordinal: number; runtime: number }>(`SELECT to_revision_id AS toRevisionId, role, ordinal, runtime
    FROM revision_edges WHERE from_revision_id = :id AND project_id = :p ORDER BY ordinal`, { id: revisionId, p: projectId })
    .map(edge => ({ ...edge, runtime: edge.runtime === 1 }));
}

function planRow(db: Db, projectId: string, assetId: string, planId: string) {
  const row = db.get<RevisionPlanRow>("SELECT * FROM workspace_revision_plans WHERE id = :id AND project_id = :p AND asset_id = :a",
    { id: planId, p: projectId, a: assetId });
  if (!row) throw new DomainFailure("not_found", "Revision plan not found in this project.");
  return row;
}

function planView(db: Db, row: RevisionPlanRow) {
  const job = row.job_id ? db.get<{ state: string; error_json: string | null }>("SELECT state, error_json FROM jobs WHERE id = :id",
    { id: row.job_id }) : undefined;
  const candidate = row.candidate_revision_id ? getRevision(db, row.project_id, row.candidate_revision_id) : null;
  return { id: row.id, digest: row.digest, sourceRevisionId: row.source_revision_id, createdAt: row.created_at,
    snapshot: JSON.parse(row.snapshot_json) as Snapshot, jobId: row.job_id, state: job?.state ?? "draft", error: parseJson(job?.error_json), candidate };
}

export function listRevisionPlans(db: Db, projectId: string, assetId: string) {
  getAsset(db, projectId, assetId);
  return db.all<RevisionPlanRow>(`SELECT * FROM workspace_revision_plans WHERE project_id = :p AND asset_id = :a
    ORDER BY created_at DESC, rowid DESC LIMIT 12`, { p: projectId, a: assetId }).map(row => planView(db, row));
}

function validateRegions(input: RevisionPlanInput, frames: ReadonlyArray<{ rect: PreviewFrame["rect"] }>) {
  const [first, last] = input.frames ?? [1, frames.length];
  if (first > last || last > frames.length) throw new DomainFailure("validation_failed", "The requested frame range does not exist.");
  return frames.slice(first - 1, last).map(({ rect: [x, y, width, height] }) => {
    const region = input.region;
    if (!region) return [x, y, width, height] as PreviewFrame["rect"];
    if (region.x + region.width > width || region.y + region.height > height) {
      throw new DomainFailure("validation_failed", "The edit rectangle exceeds the selected frame.");
    }
    return [x + region.x, y + region.y, region.width, region.height] as PreviewFrame["rect"];
  });
}

export async function prepareRevision(studio: WorkerDeps, projectId: string, assetId: string, input: RevisionPlanInput, publicProxy: boolean) {
  const current=()=>input.edit?chainSource(studio.db,projectId,assetId,input.sourceRevisionId,input.edit.expectedActiveRevisionId)
    :sourceFor(studio.db,projectId,assetId,input.sourceRevisionId);
  const source=current();
  const reportSource=source.technicalReport as {recipe?:unknown;workspaceEdit?:{version:number}}|null;
  if(!input.edit && (reportSource?.workspaceEdit?.version===2 || source.files.some(f=>f.role==="editable-source") ||
    readArt(reportSource?.recipe)))return unsupported();
  const prepared=input.edit?await checkSource(studio,source,input,publicProxy):undefined;
  const { frame, width, height } = availableImage(source);
  const report = source.technicalReport as { spec?: { form?: string; variant?: { direction?: string; action?: string }; palette?: { policy: string; colors: string[] } } } | null;
  if (report?.spec?.form === "tile" || report?.spec?.form === "layout") {
    throw new DomainFailure("capability_missing", "Tile and map revisions require topology-aware editing.");
  }
  const output = outputFor(studio.db, projectId, source);
  let preview = output?.preview;
  if (!preview) {
    const sidecar = source.files.find(file => file.fileKey === "metadata" && file.mime === "application/json");
    if (sidecar && sidecar.bytes <= PIXEL_LIMIT && await studio.blobs.verify(sidecar.sha256)) {
      preview = parseJson<{ preview?: SlotOutput["preview"] }>(new TextDecoder().decode(await studio.blobs.read(sidecar.sha256)))?.preview;
    }
  }
  if (preview && preview.kind !== "animation") throw new DomainFailure("capability_missing", "This atlas requires a specialized edit engine.");
  const selectedFrames = preview ? AnimationFrames.safeParse(preview.frames).data : undefined;
  if ((preview || report?.spec?.form === "clip") && !selectedFrames) {
    throw new DomainFailure("capability_missing", "This animation requires verified frame metadata.");
  }
  const frames = selectedFrames ?? [{ rect: [0, 0, width, height] as PreviewFrame["rect"] }];
  if (frames.some(({ rect: [x, y, w, h] }) => x + w > width || y + h > height)) {
    throw new DomainFailure("validation_failed", "Source frames exceed the atlas.");
  }
  const regions = validateRegions(input, frames);
  const frozen = freezeExecution(studio, "agent", publicProxy, prepared?.art.engine);
  activePlannerModel(frozen.execution);
  const style = source.styleRevisionId ? getStyleRevision(studio.db, projectId, source.styleRevisionId).payload : null;
  const palette = report?.spec?.palette;
  const allowedColors = palette?.policy === "strict" ? palette.colors : style?.palette.policy === "strict" ? style.palette.colors.map(c => c.hex) : null;
  const targetColor = input.targetColor?.toLowerCase();
  if (targetColor && allowedColors && !allowedColors.some(color => color.toLowerCase() === targetColor)) {
    throw new DomainFailure("capability_missing", "The requested target color is outside the locked palette.");
  }
  const snapshot: Snapshot = { ...input, ...(prepared&&{seal:prepared.seal}), ...(targetColor && { targetColor }), imageFileId: frame.id, sourceHash: frame.sha256, width, height, regions,
    frameCount: regions.length, direction: report?.spec?.variant?.direction, action: report?.spec?.variant?.action,
    dependencyIds: sourceEdges(studio.db, projectId, source.id).map(edge => edge.toRevisionId), modelRuns: 1,
    allowedColors };
  const digest = canonicalDigest({ assetId, execution: frozen.id, snapshot });
  return studio.db.transaction(() => {
    current();
    studio.db.run(`INSERT INTO workspace_revision_plans (id, project_id, asset_id, source_revision_id, execution_id, digest, snapshot_json, created_at)
      VALUES (:id, :p, :a, :source, :execution, :digest, :snapshot, :now) ON CONFLICT(project_id, digest) DO NOTHING`,
      { id: newId("erp"), p: projectId, a: assetId, source: source.id, execution: frozen.id, digest,
        snapshot: JSON.stringify(snapshot), now: iso(studio.clock.now()) });
    const row = studio.db.get<RevisionPlanRow>("SELECT * FROM workspace_revision_plans WHERE project_id = :p AND digest = :digest", { p: projectId, digest })!;
    observe("revision.planned", { assetId, revisionId: source.id, modelRuns: 1 });
    return planView(studio.db, row);
  });
}

export function confirmRevision(studio: WorkerDeps, projectId: string, assetId: string, planId: string, digest: string, publicProxy: boolean) {
  return studio.db.transaction(() => {
    const row = planRow(studio.db, projectId, assetId, planId);
    if (row.digest !== digest) throw new DomainFailure("revision_conflict", "Preview the current edit plan before confirming.");
    executionById(studio, row.execution_id, publicProxy);
    if (row.job_id) return planView(studio.db, row);
    const snapshot=JSON.parse(row.snapshot_json) as Snapshot;
    if(snapshot.seal)chainSource(studio.db,projectId,assetId,row.source_revision_id,snapshot.seal.activeId);
    else sourceFor(studio.db, projectId, assetId, row.source_revision_id);
    const request: z.infer<typeof PlanRequest> = { type: "workspace-revision/1", revisionPlanId: row.id };
    const { job } = studio.queue.enqueue({ projectId, kind: "generation", request, idempotencyKey: "revision:" + row.id, maxAttempts: 2,
      apply: jobId => { studio.db.run("UPDATE workspace_revision_plans SET job_id = :job WHERE id = :id", { job: jobId, id: planId }); } });
    return planView(studio.db, { ...row, job_id: job.id });
  });
}

const colorOf = (pixels: Buffer, index: number) => "#" + pixels.toString("hex", index, index + 3);

function regionPixels(width: number, regions: PreviewFrame["rect"][]) {
  const indices = new Set<number>();
  for (const [x, y, w, h] of regions) {
    for (let row = y; row < y + h; row++) for (let col = x; col < x + w; col++) indices.add((row * width + col) * 4);
  }
  return indices;
}

export async function readPng(png: Uint8Array, width: number, height: number) {
  try {
    const image = sharp(png, { limitInputPixels: PIXEL_LIMIT });
    const meta = await image.metadata();
    if (meta.format === "png" && meta.width === width && meta.height === height && (meta.pages ?? 1) === 1) {
      return await image.toColourspace("srgb").ensureAlpha().raw().toBuffer();
    }
  } catch {
    // The input is treated as invalid when it cannot be decoded within the pixel limit.
  }
  throw new DomainFailure("validation_failed", "Supply a valid, single PNG with the original canvas dimensions.");
}

function registerReplacement(studio: WorkerDeps, projectId: string, source: ReturnType<typeof getRevision>, raster: PublishFile,
    proof: Record<string, unknown>, attemptId?: string) {
  const sourceOutput = outputFor(studio.db, projectId, source);
  const { auxiliary, ...preview } = sourceOutput ?? {};
  // A later manual edit has new pixels. Keep provenance edges, never inherit the old pose confirmation.
  const { referencePlan: _referencePlan, ...sourceReport } = (source.technicalReport ?? {}) as Record<string, unknown>;
  const files = source.files.map(file => file.fileKey === raster.fileKey ? raster : {
    fileKey: file.fileKey, role: file.role, idx: file.idx, blob: getBlob(studio.db, file.sha256)!,
  });
  return publishRevision(studio.db, studio.clock, {
    projectId, assetId: source.assetId, predecessorId: source.id, payload: source.payload,
    styleRevisionId: source.styleRevisionId, origin: "edit", jobAttemptId: attemptId, files,
    edges: sourceEdges(studio.db, projectId, source.id),
    technicalReport: { ...sourceReport, workspaceEdit: {
      version: 1, sourceRevisionId: source.id, machinePassed: true, ...proof, output: { ...preview },
    } },
  });
}

export async function executeWorkspaceRevision(ctx: HandlerContext, payload: unknown) {
  const { revisionPlanId } = PlanRequest.parse(payload);
  const projectId = ctx.job.project_id;
  const row = ctx.db.get<RevisionPlanRow>("SELECT * FROM workspace_revision_plans WHERE id = :id AND project_id = :p AND job_id = :job",
    { id: revisionPlanId, p: projectId, job: ctx.job.id });
  if (!row) throw new DomainFailure("not_found", "The queued candidate plan does not exist.");
  const snapshot = JSON.parse(row.snapshot_json) as Snapshot;
  if(snapshot.seal){
    const parent=chainSource(ctx.db,projectId,row.asset_id,row.source_revision_id,snapshot.seal.activeId,false);
    try{
      if(row.digest!==canonicalDigest({assetId:row.asset_id,execution:row.execution_id,snapshot}))throw new DomainFailure("validation_failed","Changed revision plan.");
      return await executeEdit(ctx,row,parent,{...snapshot,seal:snapshot.seal},sourceEdges(ctx.db,projectId,parent.id));
    }catch(err){
      observe("revision.candidate",{assetId:row.asset_id,parentRevisionId:parent.id,outcome:"failed",
         reason:err instanceof DomainFailure&&err.details?.reason||"edit_invalid"});
      throw err;
    }
  }
  const source = sourceFor(ctx.db, projectId, row.asset_id, row.source_revision_id);
  const { frame } = availableImage(source);
  if (frame.sha256 !== snapshot.sourceHash || !await ctx.blobs.verify(frame.sha256)) {
    throw new DomainFailure("validation_failed", "The original image failed its checksum.");
  }
  const { width, height } = snapshot;
  const pixels = await readPng(await ctx.blobs.read(frame.sha256), width, height);
  const indices = regionPixels(width, snapshot.regions);
  const histogram = new Map<string, number>();
  for (const index of indices) {
    if (!pixels[index + 3]) continue;
    const color = colorOf(pixels, index);
    histogram.set(color, (histogram.get(color) ?? 0) + 1);
  }
  const partKey = "pixel-recipe";
  const part = ctx.queue.ensureParts(ctx.attempt, [{ partKey }])[0]!;
  if (["sending", "uncertain"].includes(part.remote_state)) {
    const issue = new DomainFailure("submission_uncertain", "The previous revision model call may have been charged.");
    ctx.queue.needsAttention(ctx.attempt, issue);
    return;
  }
  let recipe = PaletteEdit.safeParse(parseJson(part.processed_json)).data;
  if (!recipe) {
    const execution = executionById(ctx, row.execution_id);
    const swatches = [...histogram].sort((a, b) => b[1] - a[1]).slice(0, 128);
    if (!swatches.length) throw new DomainFailure("validation_failed", "No visible pixels were found inside the selected region.");
    const targets = snapshot.targetColor ? [snapshot.targetColor] : snapshot.allowedColors?.map(color => color.toLowerCase());
    const color = targets?.length ? z.enum(targets) : HexColor;
    const authored = source.technicalReport as { recipe?: { drawing?: { parts?: { name: string; ops: { color?: string }[] }[] } } } | null;
    const partColors = authored?.recipe?.drawing?.parts?.filter(part=>Array.isArray(part.ops)).map(part => ({
      name: part.name, colors: [...new Set(part.ops.flatMap(op => op.color && histogram.has(op.color.toLowerCase()) ? [op.color.toLowerCase()] : []))],
    }));
    const validEdit = z.strictObject({
      outcome: z.enum(["apply", "blocked"]),
      changes: z.array(z.strictObject({ swatch: z.int().min(1).max(swatches.length), color })).max(16),
      summary: z.string().trim().min(1).max(240),
    }).superRefine(({ outcome, changes }, context) => {
      if (outcome === "blocked") {
        if (changes.length) context.addIssue({ code: "custom", message: "Blocked requests cannot contain changes", path: ["changes"] });
        return;
      }
      const seen = new Set<number>();
      for (const [index, change] of changes.entries()) {
        if (seen.has(change.swatch)) context.addIssue({ code: "custom", message: "Use each swatch at most once", path: ["changes", index, "swatch"] });
        seen.add(change.swatch);
      }
      if (changes.every(change => swatches[change.swatch - 1]?.[0] === change.color.toLowerCase())) {
        context.addIssue({ code: "custom", message: "At least one shade must change", path: ["changes"] });
      }
    });
    ctx.checkpoint();
    ctx.queue.setStage(ctx.attempt, "submit");
    ctx.queue.updatePart(ctx.attempt, partKey, { remote_state: "sending" }, { countSubmission: true });
    try {
      const result = await runPlanner({ dataDir: ctx.config.paths.dataDir, execution, signal: ctx.signal,
        instruction: "You edit pixel art by choosing exact RGB substitutions within frozen regions. Choose only existing source shades needed for the change. Keep unrelated colors, silhouette and alpha unchanged. Follow allowedTargets exactly when present. Return outcome blocked with no changes if the requested edit cannot be made. Never substitute an unrelated color or choose a different target. Submit the typed result.",
        context: { instruction: snapshot.instruction, protect: snapshot.protect, source: source.technicalReport && (source.technicalReport as { spec?: unknown }).spec,
          sourcePalette: swatches.map(([rgb, pixels], index) => ({ swatch: index + 1, rgb, pixels })), authoredPartColors: partColors,
          allowedTargets: targets, frames: snapshot.frameCount, direction: snapshot.direction, action: snapshot.action },
        toolName: "submit_pixel_revision", description: "Return changes with swatch (integer index from sourcePalette) and color (target hex), plus a short summary.", schema: validEdit });
      if (result.value.outcome === "blocked") {
        throw new DomainFailure("capability_missing", "The Agent could not satisfy this edit inside its scope and locked palette.");
      }
      recipe = { summary: result.value.summary, changes: result.value.changes.map(change => ({
        from: swatches[change.swatch - 1]![0], to: change.color.toLowerCase(),
      })) };
      ctx.queue.updatePart(ctx.attempt, partKey, { remote_state: "completed", processed_json: JSON.stringify(recipe) });
    } catch (error) {
      if (ctx.signal.aborted) throw error;
      if (error instanceof DomainFailure && ["provider_auth", "provider_rejected", "validation_failed", "capability_missing"].includes(error.code)) {
        ctx.queue.updatePart(ctx.attempt, partKey, { remote_state: "rejected" });
      } else {
        ctx.queue.updatePart(ctx.attempt, partKey, { remote_state: "uncertain" });
        ctx.queue.needsAttention(ctx.attempt, new DomainFailure("submission_uncertain", "The edit request may have been charged. Check the provider before retrying."));
        return;
      }
      throw error;
    }
  }
  const allowed = snapshot.allowedColors && new Set(snapshot.allowedColors.map(color => color.toLowerCase()));
  const map = new Map<string, Buffer>();
  for (const { from, to } of recipe.changes) {
    const sourceColor = from.toLowerCase();
    if (!histogram.has(sourceColor) || map.has(sourceColor) || (allowed && !allowed.has(to.toLowerCase()))) {
      throw new DomainFailure("validation_failed", "The edit recipe violates the source colors or locked palette.");
    }
    if (sourceColor !== to.toLowerCase()) map.set(sourceColor, Buffer.from(to.slice(1), "hex"));
  }
  const edited = Buffer.from(pixels);
  let changed = 0;
  for (const index of indices) {
    if (!pixels[index + 3]) continue;
    const target = map.get(colorOf(pixels, index));
    if (!target) continue;
    target.copy(edited, index);
    changed++;
  }
  if (changed === 0) throw new DomainFailure("validation_failed", "The candidate has no pixel changes.");
  const png = await sharp(edited, { raw: { width, height, channels: 4 } }).png().toBuffer();
  const output = await ctx.blobs.putBytes(png);
  ctx.checkpoint();
  ctx.queue.setStage(ctx.attempt, "publish");
  ctx.queue.succeed(ctx.attempt, () => {
    sourceFor(ctx.db, projectId, row.asset_id, source.id);
    const candidate = registerReplacement(ctx, projectId, source, {
      fileKey: frame.fileKey, role: frame.role, idx: frame.idx,
      blob: { ...output, mime: "image/png", modality: "raster", metadata: frame.metadata },
    }, { strategy: "agent-palette", revisionPlanId, recipe, changedPixels: changed, frames: snapshot.frameCount,
      protection: { unchangedOutsideRegion: true, alphaPreserved: true }, sourceHash: frame.sha256, outputHash: output.sha256 }, ctx.attempt.id);
    ctx.db.run("UPDATE workspace_revision_plans SET candidate_revision_id = :revision WHERE id = :id", { revision: candidate.id, id: row.id });
    observe("revision.candidate", { assetId: row.asset_id, revisionId: candidate.id, outcome: "passed" });
    return { revisionId: candidate.id, sourceRevisionId: source.id, changedPixels: changed, modelRuns: 1 };
  });
}

export function manualSource(studio:WorkerDeps, projectId:string, assetId:string, sourceRevisionId:string) {
  const source = sourceFor(studio.db, projectId, assetId, sourceRevisionId);
  const { frame, width, height } = availableImage(source);
  if(readArt((source.technicalReport as {recipe?:unknown}|null)?.recipe))return unsupported();
  const spec = (source.technicalReport as { spec?: { form?: string } } | null)?.spec;
  if (outputFor(studio.db, projectId, source)?.preview || (spec?.form && spec.form !== "still") ||
      source.files.some(file => file.fileKey !== frame.fileKey && file.mime !== "application/json") || !["item", "ui", "portrait", "texture"].includes(getAsset(studio.db, projectId, assetId).family)) {
    throw new DomainFailure("capability_missing", "Manual replacement currently accepts standalone static PNG assets only.");
  }
  const style = source.styleRevisionId ? getStyleRevision(studio.db,projectId,source.styleRevisionId).payload : null;
  const colors = style?.palette.policy === "strict" ? style.palette.colors.map(c=>c.hex) : null;
  return {source, frame, width, height, colors, binary:style?.transparency==="binary"};
}

export async function submitManualRevision(studio: WorkerDeps, projectId: string, assetId: string, sourceRevisionId: string, encoded: string) {
  const {source, frame, width, height, colors, binary:binaryAlpha} = manualSource(studio,projectId,assetId,sourceRevisionId);
  if (!await studio.blobs.verify(frame.sha256)) throw new DomainFailure("validation_failed", "The original image failed its checksum.");
  const original = await readPng(await studio.blobs.read(frame.sha256), width, height);
  const changed = await readPng(Buffer.from(encoded, "base64"), width, height);
  const allowed = colors && new Set(colors.map(color=>color.toLowerCase()));
  let foreground = 0;
  for (let index = 0; index < changed.length; index += 4) {
    if (!changed[index + 3]) continue;
    foreground++;
    if ((binaryAlpha && changed[index + 3] !== 255) || (allowed && !allowed.has(colorOf(changed, index)))) {
      throw new DomainFailure("validation_failed", "The PNG violates the frozen transparency or palette rule.");
    }
  }
  if (!foreground || original.equals(changed)) throw new DomainFailure("validation_failed", "Import a visible PNG with pixel changes.");
  const png = await sharp(changed, { raw: { width, height, channels: 4 } }).png().toBuffer();
  return registerProjectBytes(studio, projectId, png, output => {
    sourceFor(studio.db, projectId, assetId, source.id);
    const candidate = registerReplacement(studio, projectId, source, {
      fileKey: frame.fileKey, role: frame.role, idx: frame.idx,
      blob: { ...output, mime: "image/png", modality: "raster", metadata: frame.metadata },
    }, { strategy: "manual-png", sourceHash: frame.sha256, outputHash: output.sha256 });
    observe("revision.candidate", { assetId, revisionId: candidate.id, outcome: "passed" });
    return candidate;
  });
}

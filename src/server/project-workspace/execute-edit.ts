import {inspectStyle} from "../generation/engines/style-inspection";
import { z } from "zod";
import { canonicalDigest } from "@/domain/canonical-json";
import { runPlanner } from "@/agent/pi-session";
import type { RevisionPlanInput } from "@/contracts/project-workspace";
import type { HandlerContext } from "../jobs/context";
import { publishRevision, type PublishFile } from "../catalog/catalog";
import { observe } from "../observability";
import { executionById } from "../runtime-settings";
import { DomainFailure } from "../errors";
import { parseJson } from "../util";
import { digest } from "../generation/engines/review/evidence";
import { applyCommand, EditCommand, guidance, instructionContext, stop } from "./revision-art";
import { checkEdit, drawEdited } from "./revision-render";
import { chainSource, checkSource, type Source, type Seal } from "./revision-chain";

type Input = RevisionPlanInput & { seal: Seal; allowedColors: string[] | null; sourceHash: string };
const Receipt = z.strictObject({ precondition: z.string(), change: EditCommand });
export async function executeEdit(
  ctx: HandlerContext,
  row: { id: string; execution_id: string; digest: string },
  source: Source,
  input: Input,
  edges: { toRevisionId: string; role: string; ordinal: number; runtime: boolean }[],
) {
  const { projectId, assetId } = source;
  const { seal, art, state, spec } = await checkSource(ctx, source, input, false, input.seal);
  const original = await drawEdited(art, state, spec, ctx.workDir, ctx.signal);
  if (digest(original.graphic.png) !== input.sourceHash) stop("edit_original_mismatch");
  const precondition = canonicalDigest({ seal, plan: row.digest });
  const partKey = "layer-edit";
  ctx.checkpoint();
  const part = ctx.queue.ensureParts(ctx.attempt, [{ partKey }])[0]!;
  const uncertain = () =>
    ctx.queue.needsAttention(
      ctx.attempt,
      new DomainFailure("submission_uncertain", "Verify the previous layer edit charge before retrying."),
    );
  if (["sending", "uncertain"].includes(part.remote_state)) {
    uncertain();
    return;
  }
  let receipt = Receipt.safeParse(parseJson(part.processed_json)).data;
  if (!receipt) {
    if (part.processed_json || part.remote_state === "completed") return stop("edit_checkpoint_invalid");
    const execution = executionById(ctx, row.execution_id);
    ctx.queue.setStage(ctx.attempt, "submit");
    ctx.queue.updatePart(ctx.attempt, partKey, { remote_state: "sending" }, { countSubmission: true });
    try {
      const result = await runPlanner({
        dataDir: ctx.config.paths.dataDir,
        execution,
        signal: ctx.signal,
        instruction: guidance,
        context: {
          instruction: input.instruction,
          protect: input.protect,
          allowedColors: input.allowedColors,
          description: spec.description,
          ...instructionContext(art, seal.locks, seal.keyRange),
        },
        schema: EditCommand,
        toolName: "submit_layer_edit",
        description: "Return one edit on the selected part at this revision, or blocked.",
      });
      receipt = { precondition, change: result.value };
      ctx.queue.updatePart(ctx.attempt, partKey, {
        remote_state: "completed",
        processed_json: JSON.stringify(receipt),
      });
    } catch (error) {
      if (ctx.signal.aborted) throw error;
      if (
        error instanceof DomainFailure &&
        ["budget_exceeded", "provider_auth", "provider_rejected", "validation_failed", "capability_missing"].includes(
          error.code,
        )
      ) {
        ctx.queue.updatePart(ctx.attempt, partKey, { remote_state: "rejected" });
        throw error;
      }
      ctx.queue.updatePart(ctx.attempt, partKey, { remote_state: "uncertain" });
      uncertain();
      return;
    }
  }
  if (receipt.precondition !== precondition) stop("edit_stale_digest");
  const cmd = receipt.change;
  const applied = applyCommand(
    art,
    state,
    spec,
    cmd,
    original.layers,
    seal.locks,
    input.allowedColors,
    seal.keyRange,
    input.region,
  );
  ctx.checkpoint();
  const next = await drawEdited(applied.draft, applied.state, spec, ctx.workDir, ctx.signal);
  const protection = await checkEdit(
    original,
    next,
    applied.targets,
    spec,
    cmd,
    applied.draft,
    input.frames,
    input.region,
  );
  const { graphic } = next;
  const audit=inspectStyle(spec,graphic.png);
  if(audit)graphic.metadata={...graphic.metadata,style:audit};
  if (art.engine === "aseprite" && !graphic.sourceFiles?.length) stop("edit_source_missing");
  const previous = source.technicalReport as Record<string, unknown>;
  const metadata = {
    version: 1,
    asset: spec.key,
    variant: spec.variant.key,
    size: [graphic.width, graphic.height],
    engine: previous.engineVersion,
    imageFile: "pixelforge-" + String(previous.slotId).replaceAll(":", "-") + ".png",
    ...graphic.metadata,
    preview: graphic.preview,
    pivot: graphic.pivot,
    revision: { parentId: source.id, precondition, recipe: applied.draft, state: applied.state, protection },
  };
  const raster = await ctx.blobs.putBytes(graphic.png);
  const data = await ctx.blobs.putBytes(new TextEncoder().encode(JSON.stringify(metadata)));
  const files: PublishFile[] = [
    {
      fileKey: "prop",
      role: "normalized",
      idx: 0,
      blob: {
        ...raster,
        mime: "image/png",
        modality: "raster",
        metadata: { width: graphic.width, height: graphic.height },
      },
    },
    {
      fileKey: "metadata",
      role: "metadata",
      idx: 0,
      blob: { ...data, mime: "application/json", modality: "data", metadata: { purpose: "pixelbolt-delivery" } },
    },
  ];
  for (const { format, bytes } of graphic.sourceFiles ?? []) {
    const stored = await ctx.blobs.putBytes(bytes);
    files.push({
      fileKey: format + "-source",
      role: "editable-source",
      idx: 0,
      blob: { ...stored, mime: "application/octet-stream", modality: "data", metadata: { format } },
    });
  }
  ctx.checkpoint();
  ctx.queue.setStage(ctx.attempt, "publish");
  ctx.queue.succeed(ctx.attempt, () => {
    chainSource(ctx.db, projectId, assetId, source.id, seal.activeId, false);
    const candidate = publishRevision(ctx.db, ctx.clock, {
      projectId,
      assetId,
      predecessorId: source.id,
      styleRevisionId: source.styleRevisionId,
      origin: "edit",
      jobAttemptId: ctx.attempt.id,
      payload: source.payload,
      files,
      edges,
      technicalReport: {
        ...previous,
        recipe: applied.draft,
        recipeKey: canonicalDigest(metadata.revision),
        foreground: graphic.foreground,
        paletteColors: graphic.paletteColors,
        qa: graphic.metadata,
        workspaceEdit: {
          version: 2,
          sourceRevisionId: source.id,
          expectedActiveRevisionId: seal.activeId,
          machinePassed: true,
          revisionPlanId: row.id,
          lockedParts: seal.locks,
          targets: [...applied.targets],
          sourceHash: input.sourceHash,
          outputHash: raster.sha256,
          state: applied.state,
          precondition,
          command: cmd,
          instructionHash: seal.instruction,
          protection,
          changedPixels: protection.changed,
          output: { preview: graphic.preview },
        },
      },
    });
    ctx.db.run("UPDATE workspace_revision_plans SET candidate_revision_id=:id WHERE id=:plan AND project_id=:project", {
      id: candidate.id,
      plan: row.id,
      project: projectId,
    });
    observe("revision.candidate", {
      assetId,
      revisionId: candidate.id,
      parentRevisionId: source.id,
      operations: 1,
      protectedPixels: protection.protectedPixels,
      changedPixels: protection.changed,
      outcome: "passed",
    });
    return { revisionId: candidate.id, sourceRevisionId: source.id, changedPixels: protection.changed, modelRuns: 1 };
  });
}

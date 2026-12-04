import { writeFile } from "node:fs/promises";
import path from "node:path";
import { createAsset, publishRevision, reviewRevision } from "../catalog/catalog";
import type { HandlerContext } from "../jobs/context";

export async function publishGeneratedProp(ctx: HandlerContext, input: {
  name: string;
  kind: string;
  itemKey: string;
  size: number;
  styleRevisionId: string;
  image: { png: Uint8Array; pivot: readonly number[]; foreground: number; paletteColors: number };
  provenance: Record<string, unknown>;
  result: Record<string, unknown>;
}) {
  const { job, db, clock } = ctx;
  const projectId = job.project_id;
  const { size, image, styleRevisionId } = input;
  const stagedFile = path.join(ctx.workDir, "prop.png");
  await writeFile(stagedFile, image.png, { flag: "wx" });
  ctx.checkpoint();
  const stored = await ctx.blobs.putFile(stagedFile);
  ctx.queue.setStage(ctx.attempt, "publish");

  ctx.queue.succeed(ctx.attempt, () => {
    const asset = createAsset(db, clock, { projectId, family: "item", kind: input.kind, name: input.name });
    const revision = publishRevision(db, clock, {
      projectId, assetId: asset.id, styleRevisionId, origin: "generation", jobAttemptId: ctx.attempt.id,
      payload: {
        itemKey: input.itemKey,
        representations: [{
          role: "world", state: "default", fileId: "prop", rect: [0, 0, size, size], sourceOffset: [0, 0],
          logicalSize: [size, size], pivot: image.pivot,
        }],
      },
      files: [{
        fileKey: "prop", role: "normalized", idx: 0,
        blob: { sha256: stored.sha256, bytes: stored.bytes, mime: "image/png", modality: "raster", metadata: { width: size, height: size } },
      }],
      technicalReport: { ...input.provenance, foreground: image.foreground, paletteColors: image.paletteColors },
    });
    reviewRevision(db, clock, {
      projectId, assetId: asset.id, revisionId: revision.id, decision: "approve", expectedActiveRevisionId: null, reason: null,
    });
    const [file] = revision.files;
    if (!file) throw new Error("Generated revision has no PNG");
    return { ...input.result, assetId: asset.id, revisionId: revision.id, fileId: file.id, sha256: stored.sha256 };
  });
}

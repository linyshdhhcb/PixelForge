import { canonicalDigest } from "@/domain/canonical-json";
import type { AssetSpec } from "@/contracts/asset-plan";
import { createAsset, publishRevision, type RevisionView, type PublishFile } from "../../catalog/assets";
import type { HandlerContext } from "../../jobs/context";
import type { Graphic } from "../../generation/engines/pixelbolt/pixelbolt";
import { observe } from "../../observability";
import { invariant, type Report } from "./graph";

export type Product = { graphic: Graphic; spec: AssetSpec; recipe: unknown; proof?: unknown };
export async function register(
  ctx: HandlerContext,
  id: string,
  key: string,
  style: string | null,
  product: Product,
  old?: RevisionView,
  source?: string,
) {
  const { db, clock, job, attempt, queue } = ctx,
    projectId = job.project_id;
  const { graphic: g, spec, recipe, proof } = product;
  const info = { ...g.metadata, preview: g.preview, pivot: g.pivot, proof, sourceRevisionId: old?.id };
  const files: PublishFile[] = [];
  for (const [idx, image] of [{ key: "prop", ...g }, ...(g.auxiliary ?? [])].entries()) {
    const bytes = await ctx.blobs.putBytes(image.png);
    files.push({
      fileKey: image.key,
      role: idx ? "auxiliary" : "normalized",
      idx,
      blob: { ...bytes, mime: "image/png", modality: "raster", metadata: { width: image.width, height: image.height } },
    });
  }
  const meta = await ctx.blobs.putBytes(new TextEncoder().encode(JSON.stringify(info)));
  files.push({
    fileKey: "metadata",
    role: "metadata",
    idx: 0,
    blob: { ...meta, mime: "application/json", modality: "data", metadata: { purpose: "pixelbolt-delivery" } },
  });
  const prior = old?.technicalReport as Report | undefined;
  const payload = structuredClone(g.catalog?.payload ?? old?.payload);
  if (
    spec.variant.season &&
    prior?.spec.variant.season &&
    payload &&
    typeof payload === "object" &&
    "representations" in payload
  )
    for (const part of payload.representations as { state: string }[])
      if (part.state === prior.spec.variant.season) part.state = spec.variant.season;
  const technicalReport = {
    revisionSet: id,
    bindingOnly: !!source,
    slotId: prior?.slotId ?? "set:" + spec.key,
    spec,
    recipe,
    recipeKey: canonicalDigest(recipe),
    engineVersion: prior?.engineVersion ?? "pixelbolt/0.23.0",
    qa: info,
    proof: proof ?? null,
    foreground: g.foreground,
    paletteColors: g.paletteColors,
  };
  const edges = source
    ? [{ role: "structure", runtime: true, toRevisionId: source, ordinal: 0 }]
    : old
      ? [{ role: "reference", runtime: false, toRevisionId: old.id, ordinal: 0 }]
      : [];
  ctx.checkpoint();
  return queue.fenced(attempt, () => {
    invariant(!queue.parts(job.id).find((t) => t.part_key === key)?.processed_json, "duplicate_set_part");
    const assetId =
      old?.assetId ??
      createAsset(db, clock, { projectId, family: g.catalog!.family, kind: g.catalog!.kind, name: spec.name }).id;
    const revision = publishRevision(db, clock, {
      projectId,
      assetId,
      predecessorId: old?.id,
      styleRevisionId: old?.styleRevisionId ?? style,
      jobAttemptId: attempt.id,
      files,
      payload,
      technicalReport,
      edges,
      origin: source ? "composition" : old ? "edit" : "generation",
    });
    queue.updatePart(attempt, key, {
      processed_json: JSON.stringify({ output: revision.id }),
      accounted_bytes: files.reduce((n, f) => n + f.blob.bytes, 0),
    });
    observe("set.registered", { batchId: id, slotId: key, revisionId: revision.id, outcome: "succeeded" });
    return revision.id;
  });
}

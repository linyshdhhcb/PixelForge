import { ReferencePose, type ReferenceDerivation, type ReferencePreview, type ReferenceResult, type ReferenceState }
  from "@/contracts/reference-derivation";
import type { RasterIR } from "@/contracts/asset-ir";
import { canonicalDigest } from "@/domain/canonical-json";
import { createAsset, getAsset, publishRevision, type RevisionView } from "../catalog/catalog";
import { renderReferenceIdle } from "../generation/engines/reference-idle";
import type { Studio } from "../studio";
import {
  conflict, decideReference, previousConfirmation, publishReferenceFiles, referenceChildren, referenceSource,
} from "./reference-candidates";
import { readReference } from "./reference-preview";

const role = "reference-pose";
const version = "reference-idle/1";

function lock(p: ReferencePreview, pose: ReferencePose, mode: ReferenceResult["mode"]) {
  return { version, mode, source: referenceSource(p), pose, consent: "local-only" as const, bounds: p.bounds };
}

type Plan = ReturnType<typeof lock> & { digest: string; key: string };
function planOf(revision: RevisionView) {
  const report = revision.technicalReport as { referencePlan?: Plan; raster?: RasterIR } | null;
  const plan = report?.referencePlan;
  if (!plan || plan.version !== version) return null;
  const { key: _key, digest, ...input } = plan;
  const file = revision.files.find(f => f.fileKey === "prop");
  if (revision.origin !== "local_process" || !ReferencePose.safeParse(plan.pose).success ||
      canonicalDigest(input) !== digest || plan.consent !== "local-only" || !file ||
      report?.raster?.sha256 !== file.sha256 || plan.source.projectId !== revision.projectId ||
      (plan.mode === "design" && file.sha256 !== plan.source.sha256)) conflict();
  return { plan, file, raster: report.raster };
}

function result(studio: Studio, p: ReferencePreview, revision: RevisionView, title?: string): ReferenceResult {
  const record = planOf(revision);
  if (!record || record.plan.digest !== canonicalDigest(lock(p, record.plan.pose, record.plan.mode))) conflict();
  const { file, plan, raster } = record;
  return { projectId: revision.projectId, assetId: revision.assetId, revisionId: revision.id, fileId: file.id,
    number: revision.number, sha256: file.sha256, title: title ?? getAsset(studio.db, p.projectId, revision.assetId).name,
    status: revision.status, mode: plan.mode, pose: plan.pose,
    durations: raster.preview?.frames.map(frame => frame.durationMs ?? 0) ?? [] };
}

/** A local workspace edit. This path has no access to a planning or generation session. */
export async function referenceDerivation(studio: Studio, projectId: string, assetId: string,
  input: ReferenceDerivation): Promise<ReferenceState | ReferenceResult> {
  const { preview, revision, png } = await readReference(studio, projectId, assetId, input.revisionId);
  if (preview.sha256 !== input.sha256) conflict();
  const identity = planOf(revision)?.plan;
  const frozen = identity?.mode === "design" ? identity.pose : null;
  if (input.action === "inspect") {
    return { pose: frozen, results: referenceChildren(studio, preview, role)
      .map(({ root, title }) => result(studio, preview, root, title)) };
  }
  if ("resultId" in input) {
    const decided = await decideReference(studio, preview, role, input.resultId, input.action, r => result(studio, preview, r));
    return result(studio, preview, decided);
  }
  if ((input.action === "idle") !== Boolean(frozen)) conflict();
  const pose = input.action === "design" ? input.pose : frozen!;
  const mode = input.action;
  const frozenInput = lock(preview, pose, mode);
  const key = canonicalDigest({ source: referenceSource(preview), confirmation: input.requestId });
  const digest = canonicalDigest(frozenInput);
  const previous = () => previousConfirmation(studio, preview, role, key, digest);
  const prior = previous();
  if (prior) return result(studio, preview, prior);

  const art = await renderReferenceIdle(png, preview.bounds, pose, mode);
  const { width, height, raster, spec, foreground, paletteColors } = art;
  const published = await publishReferenceFiles(studio, preview, [
    { fileKey: "prop", role: "normalized", idx: 0, data: art.png,
      blob: { mime: "image/png", modality: "raster", metadata: { width, height } } },
    ...(raster.preview ? [{ fileKey: "metadata", role: "metadata", idx: 0,
      data: new TextEncoder().encode(JSON.stringify({ preview: raster.preview, pivot: raster.pivot })),
      blob: { mime: "application/json", modality: "data" as const, metadata: { purpose: "animation" } } }] : []),
  ], files => {
    const duplicate = previous();
    if (duplicate) return duplicate;
    const { db, clock } = studio;
    const asset = createAsset(db, clock, { projectId, family: art.family, kind: art.kind,
      name: preview.title.slice(0, 100) + (mode === "design" ? " · " + pose.direction : " · Idle") });
    const next = publishRevision(db, clock, { projectId, assetId: asset.id, styleRevisionId: preview.styleRevisionId,
      origin: "local_process", payload: art.payload, files,
      edges: [{ toRevisionId: revision.id, role, ordinal: 0, runtime: false }],
      technicalReport: { engine: "reference-idle", engineVersion: "1.0.0", spec, raster, foreground, paletteColors,
        referencePlan: { ...frozenInput, digest, key } } });
    if (!planOf(next)) conflict();
    return next;
  });
  return result(studio, preview, published);
}

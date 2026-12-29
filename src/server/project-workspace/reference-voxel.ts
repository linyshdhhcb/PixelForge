import { PlanBrief } from "@/contracts/asset-plan";
import type { ReferencePreview } from "@/contracts/reference-derivation";
import { ReferenceVoxelPlan, type ReferenceVoxel, type ReferenceVoxelResult,
  type ReferenceVoxelState } from "@/contracts/reference-voxel";
import { canonicalDigest } from "@/domain/canonical-json";
import { createAsset, getAsset, getRevision, publishRevision, type RevisionView } from "../catalog/catalog";
import { hasBlockedMaterialLicense } from "../catalog/library";
import { DomainFailure } from "../errors";
import { referenceSlices } from "../generation/engines/voxel/reference-slices";
import { assertVoxelBrief } from "../generation/planning/voxel-brief";
import type { Studio } from "../studio";
import { assertVoxelAccess } from "../voxel-access";
import { conflict, decideReference, previousConfirmation, publishReferenceFiles, referenceChildren, referenceSource } from "./reference-candidates";
import { checkReferenceModel, readReferencePreview, referenceModelOutput, renderReferenceModel } from "./reference-model";
import { readReference } from "./reference-preview";
import { sourceEdges, sourceFor } from "./workspace-revisions";

const role = "reference-volume";
type Create = Extract<ReferenceVoxel, { action: "create" }>;
type Render = { digest: string; work: Promise<RevisionView> };
const rendering = new WeakMap<Studio, Map<string, Render>>();

function rootPlan(revision: RevisionView) {
  const parsed = ReferenceVoxelPlan.safeParse((revision.technicalReport as {referencePlan?: unknown})?.referencePlan);
  if (!parsed.success || revision.origin !== "local_process") conflict();
  const { key: _key, digest, ...plan } = parsed.data;
  if (canonicalDigest(plan) !== digest || plan.source.projectId !== revision.projectId ||
      revision.styleRevisionId !== plan.source.styleRevisionId) conflict();
  return parsed.data;
}

function result(studio: Studio, p: ReferencePreview, root: RevisionView, current = root, title?: string): ReferenceVoxelResult {
  const plan = rootPlan(root);
  const { projectId } = p;
  if (title === undefined) {
    const asset = getAsset(studio.db, projectId, root.assetId);
    if (asset.archivedAt) conflict();
    title = asset.name;
  }
  if (hasBlockedMaterialLicense(root.technicalReport) ||
      canonicalDigest(plan.source) !== canonicalDigest(referenceSource(p))) conflict();
  if (root.id !== current.id && (root.status !== "approved" || current.status !== "approved" ||
      current.origin !== "edit" || current.assetId !== root.assetId ||
      (current.technicalReport as {referenceRootId?: string})?.referenceRootId !== root.id ||
      hasBlockedMaterialLicense(current.technicalReport))) conflict();
  return { projectId, artifact: referenceModelOutput(current, title), status: current.status,
    number: current.number, volume: plan.volume };
}

function history(studio: Studio, p: ReferencePreview): ReferenceVoxelState {
  const children = referenceChildren(studio, p, role, true);
  return { results: children.map(({ root, current, title }) => result(studio, p, root, current, title)) };
}

function frozenPlan(preview: ReferencePreview, input: Create) {
  const { volume, consent, productionMode, maxOutputBytes } = input;
  const { grid, cellPx } = volume;
  const brief = PlanBrief.parse({ prompt: "One static voxel prop", productionMode, locale: "en", voxel: { grid, cellPx },
    budget: { maxModelRuns: 0, maxVariants: 1, maxOutputBytes } });
  assertVoxelBrief(brief, false, true, productionMode, false);
  const source = referenceSource(preview);
  const plan = { version: "reference-voxel/1", mode: "voxel", source, volume, productionMode, consent, maxOutputBytes };
  const key = canonicalDigest({ source, confirmation: input.requestId });
  return ReferenceVoxelPlan.parse({ ...plan, key, digest: canonicalDigest(plan) });
}

async function create(studio: Studio, p: ReferencePreview, png: Uint8Array, plan: ReferenceVoxelPlan) {
  const { key, digest, volume } = plan;
  const previous = () => previousConfirmation(studio, p, role, key, digest);
  const prior = previous();
  if (prior) return prior;
  const pending = rendering.get(studio) ?? new Map<string, Render>();
  rendering.set(studio, pending);
  const duplicate = pending.get(key);
  if (duplicate) {
    if (digest !== duplicate.digest) throw new DomainFailure("idempotency_conflict", "These settings need a new confirmation.");
    return duplicate.work;
  }
  if (pending.size >= 2) throw new DomainFailure("project_busy", "Two local models are rendering. Retry shortly.");
  const render = async () => {
    const recipe = await referenceSlices(png, volume);
    const model = await renderReferenceModel(recipe, volume.cellPx);
    if (model.files.reduce((sum, f) => sum + f.data.byteLength, 0) > plan.maxOutputBytes)
      throw new DomainFailure("budget_exceeded", "Voxel output exceeds the confirmed limit.");
    return publishReferenceFiles(studio, p, model.files, files => {
      assertVoxelAccess(false);
      const existing = previous();
      if (existing) return existing;
      const { db, clock } = studio;
      const projectId = p.projectId;
      const asset = createAsset(db, clock, { projectId, family: model.family, kind: model.kind,
        name: p.title.slice(0, 100) + " · 3D" });
      const revision = publishRevision(db, clock, { projectId, assetId: asset.id, styleRevisionId: p.styleRevisionId,
        origin: "local_process", payload: model.payload, files,
        edges: [{ toRevisionId: p.revisionId, role, ordinal: 0, runtime: false }],
        technicalReport: { ...model.report, referencePlan: plan } });
      checkReferenceModel(revision);
      return revision;
    });
  };
  const work = render();
  pending.set(key, { work, digest });
  try { return await work; } finally { pending.delete(key); }
}

export async function referenceVoxel(studio: Studio, projectId: string, assetId: string,
  input: ReferenceVoxel): Promise<ReferenceVoxelState | ReferenceVoxelResult> {
  assertVoxelAccess(false);
  const { preview, png } = await readReference(studio, projectId, assetId, input.revisionId);
  if (input.sha256 !== preview.sha256) conflict();
  if (input.action === "inspect") return history(studio, preview);
  if (input.action === "create") {
    const revision = await create(studio, preview, png, frozenPlan(preview, input));
    return result(studio, preview, revision);
  }
  const revision = await decideReference(studio, preview, role, input.resultId, input.action, r => {
    if (r.origin !== "local_process") conflict();
    if (r.status !== "rejected") checkReferenceModel(r);
    result(studio, preview, r);
  });
  return result(studio, preview, revision);
}

/** Only the two renderable previews, scoped to the current source. Delivery remains approval-only. */
export async function candidateView(studio: Studio, project: string, asset: string, id: string, kind: "atlas" | "glb") {
  const validate = () => {
    assertVoxelAccess(false);
    const { db } = studio;
    const revision = getRevision(db, project, id);
    const plan = rootPlan(revision);
    if (revision.status !== "candidate" || plan.source.assetId !== asset ||
        getAsset(db, project, revision.assetId).archivedAt || hasBlockedMaterialLicense(revision.technicalReport) ||
        !sourceEdges(db, project, id).some(e => !e.runtime && e.role === role && e.toRevisionId === plan.source.revisionId))
      conflict();
    const source = sourceFor(db, project, asset, plan.source.revisionId);
    if (source.status !== "approved" ||
        !source.files.some(f => f.id === plan.source.fileId && f.sha256 === plan.source.sha256)) conflict();
    return { revision, plan };
  };
  const { revision, plan } = validate();
  if (!await studio.blobs.verify(plan.source.sha256)) conflict();
  const bytes = await readReferencePreview(studio, revision, kind);
  if (validate().plan.digest !== plan.digest) conflict();
  return bytes;
}

import type { SlotOutput, AssetSpec } from "@/contracts/asset-plan";
import type { RevisionPlanInput } from "@/contracts/project-workspace";
import { canonicalDigest } from "@/domain/canonical-json";
import type { Db } from "../db/connection";
import { DomainFailure } from "../errors";
import { getRevision, getAsset } from "../catalog/catalog";
import { hasBlockedMaterialLicense } from "../catalog/library";
import type { WorkerDeps } from "../jobs/context";
import { readArt, LayerState, initialState, stop } from "./revision-art";
import { lookupAssetPlan } from "../generation/planning/asset-harness";
import { lockedEngine } from "../generation/engines/registry";
import { asepriteExecutable } from "../generation/engines/aseprite/runtime";
import { localSettingsOnly } from "../runtime-settings";
import type { State } from "./revision-art";

export type Source = ReturnType<typeof getRevision>;
export type RevisionReport = {
  planId?: string;
  slotId?: string;
  slotDigest?: string;
  engineVersion?: string;
  spec?: AssetSpec;
  recipe?: unknown;
  workspaceEdit?: {
    version: number;
    machinePassed: boolean;
    state?: State;
    sourceRevisionId: string;
    expectedActiveRevisionId?: string;
    output?: Pick<SlotOutput, "preview">;
    lockedParts?: string[];
  };
};
export type Seal = {
  art: string;
  spec: string;
  activeId: string;
  parentId: string;
  files: string;
  instruction: string;
  locks: string[];
  keyRange?: [number, number];
};
export const on = () => process.env.PIXELFORGE_CONVERSATION_EDITS === "1";
export const unsupported = (): never => {
  throw new DomainFailure(
    "capability_missing",
    "This revision requires a replayable local recipe. A standalone PNG supports restricted palette changes only.",
  );
};
export function chainSource(
  db: Db,
  projectId: string,
  assetId: string,
  id: string,
  active: string,
  checkCurrent = true,
) {
  const asset = getAsset(db, projectId, assetId);
  const source = getRevision(db, projectId, id);
  if (source.assetId !== assetId) throw new DomainFailure("not_found", "Revision outside this asset.");
  const previous = (source.technicalReport as RevisionReport | null)?.workspaceEdit;
  if (
    asset.archivedAt ||
    (checkCurrent && asset.approvedRevisionId !== active) ||
    !(
      source.status === "approved" ||
      (source.status === "candidate" &&
        previous?.version === 2 &&
        previous.machinePassed &&
        previous.expectedActiveRevisionId === active)
    )
  )
    throw new DomainFailure("revision_conflict", "The selected revision no longer matches the active chain.");
  if (hasBlockedMaterialLicense(source.technicalReport)) stop("edit_invalid_license");
  return source;
}
export function resolveArtwork(db: Db, source: Source) {
  const report = source.technicalReport as RevisionReport | null;
  const spec = report?.spec,
    art = readArt(report?.recipe);
  if (
    !art ||
    !spec ||
    !report?.planId ||
    !report.slotId ||
    !report.slotDigest ||
    spec.profile !== "prop" ||
    !["clip", "still"].includes(spec.form) ||
    (report.workspaceEdit && report.workspaceEdit.version !== 2)
  )
    return unsupported();
  const slot = lookupAssetPlan(db, source.projectId, report.planId).plan.slots.find((s) => s.id === report.slotId);
  const route = slot?.engine;
  if (
    !slot ||
    !route ||
    slot.digest !== report.slotDigest ||
    canonicalDigest(slot.spec) !== canonicalDigest(spec) ||
    !lockedEngine(route, spec) ||
    (!route.stillArt && !route.motionArt) ||
    report.engineVersion !== route.version
  )
    return unsupported();
  const state = report.workspaceEdit ? LayerState.parse(report.workspaceEdit.state) : initialState(art, spec);
  const sampling = state.sampling;
  const first = sampling.map((_, i) => 1 + sampling.slice(0, i).reduce((a, b) => a + b, 0));
  return { report, art, spec, state, first };
}
export async function checkSource(
  studio: WorkerDeps,
  source: Source,
  input: RevisionPlanInput,
  publicProxy: boolean,
  prior?: Seal,
) {
  if (!prior && !on()) return unsupported();
  const { art, spec, state, first, report } = resolveArtwork(studio.db, source);
  if (art.engine === "aseprite") {
    localSettingsOnly(publicProxy);
    if (!asepriteExecutable() || !source.files.some((f) => f.fileKey === "aseprite-source")) return unsupported();
  }
  if (
    !input.edit ||
    input.targetColor ||
    !source.files.some((f) => f.fileKey === "prop") ||
    source.files.some((f) => !["prop", "metadata", "aseprite-source"].includes(f.fileKey))
  )
    return unsupported();
  const files = source.files.map((f) => f.sha256);
  const refs = studio.db.all<{ id: string }>(
    "SELECT to_revision_id AS id FROM revision_edges WHERE from_revision_id=:id AND project_id=:p ORDER BY ordinal",
    { id: source.id, p: source.projectId },
  );
  const declared = (report as { dependencies?: string[] }).dependencies ?? [];
  if (declared.some((id) => !refs.some((ref) => ref.id === id))) stop("edit_dependency_missing");
  for (const ref of refs) {
    const dependency = getRevision(studio.db, source.projectId, ref.id);
    if (
      dependency.status !== "approved" ||
      !dependency.files.length ||
      hasBlockedMaterialLicense(dependency.technicalReport)
    )
      stop("edit_dependency_missing");
    files.push(...dependency.files.map((f) => f.sha256));
  }
  if (!files.length || !(await Promise.all(files.map((f) => studio.blobs.verify(f)))).every(Boolean))
    stop("edit_missing_source");
  const locks = [...new Set(input.edit.lockedParts)].sort();
  if (locks.some((k) => !art.drawing.parts.some((p) => p.name === k))) stop("edit_unknown_part");
  let keyRange: [number, number] | undefined;
  if (input.frames && first.length) {
    const [a, b] = input.frames;
    keyRange = [first.findIndex((f) => f >= a), first.findLastIndex((f) => f <= b)];
    if (keyRange[0] < 0 || keyRange[0] > keyRange[1]) stop("edit_event_range");
  }
  const seal: Seal = {
    art: canonicalDigest({ art, state }),
    spec: canonicalDigest(spec),
    files: canonicalDigest(files),
    parentId: source.id,
    activeId: input.edit.expectedActiveRevisionId,
    instruction: canonicalDigest({ instruction: input.instruction, protect: input.protect }),
    locks,
    ...(keyRange && { keyRange }),
  };
  if (prior && canonicalDigest(prior) !== canonicalDigest(seal)) stop("edit_stale_digest");
  return { seal, art, state, spec };
}
export function conversationHistory(db: Db, projectId: string, assetId: string, revisionId?: string) {
  const asset = getAsset(db, projectId, assetId);
  const current = asset.approvedRevisionId;
  if (revisionId && getRevision(db, projectId, revisionId).assetId !== assetId)
    throw new DomainFailure("not_found", "Unknown revision.");
  const ids = db.all<{ id: string }>(
    `SELECT id FROM asset_revisions WHERE project_id=:p AND asset_id=:a AND
   (status='approved' OR json_extract(technical_report_json,'$.workspaceEdit.version')=2)
   ORDER BY number`,
    { p: projectId, a: assetId },
  );
  const revisions = ids.map(({ id }) => {
    const r = getRevision(db, projectId, id);
    const report = r.technicalReport as RevisionReport | null;
    const meta = report?.workspaceEdit;
    const art = readArt(report?.recipe);
    const editable = !!art && !!report?.planId && report.spec?.profile === "prop" && (!meta || meta.version === 2);
    const files = r.files.map(({ id, fileKey, sha256, mime, bytes, metadata }) => ({
      id,
      fileKey,
      sha256,
      mime,
      bytes,
      metadata,
    }));
    return {
      id,
      number: r.number,
      status: r.status,
      parentId: meta?.sourceRevisionId ?? null,
      baseId: meta?.expectedActiveRevisionId ?? null,
      parts: editable ? art!.drawing.parts.map((p) => p.name) : [],
      locked: meta?.lockedParts ?? [],
      editable,
      files,
      animation: report?.spec?.form === "clip",
      active: id === current,
    };
  });
  const jobs = db.all<{
    id: string;
    parentId: string;
    candidateId: string | null;
    jobId: string;
    state: string;
    code: string | null;
  }>(
    `
 SELECT p.id,p.source_revision_id parentId,p.candidate_revision_id candidateId,p.job_id jobId,j.state,json_extract(j.error_json,'$.code') code
 FROM workspace_revision_plans p JOIN jobs j ON j.id=p.job_id AND j.project_id=p.project_id
 WHERE p.asset_id=:a AND p.project_id=:p AND json_extract(p.snapshot_json,'$.edit.version')='parts/1'
 ORDER BY p.rowid DESC`,
    { a: assetId, p: projectId },
  );
  return {
    activeId: current,
    enabled: on(),
    revisions: revisionId ? revisions.filter((r) => r.id === revisionId) : revisions,
    jobs: revisionId ? jobs.filter((j) => j.candidateId === revisionId || j.parentId === revisionId) : jobs,
  };
}

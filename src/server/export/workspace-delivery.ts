import { z } from "zod";
import { Id, Sha256Hex } from "@/contracts/common";
import { canonicalDigest } from "@/domain/canonical-json";
import { getAsset, getProject, getRevision } from "../catalog/catalog";
import { DomainFailure } from "../errors";
import { observe } from "../observability";
import type { Studio } from "../studio";
import { invalidFiles } from "./verify-inventory";
import { requestExport } from "./exports";
import { buildPortablePackage, resolveClosure } from "./package";

export const DeliverySelection = z.strictObject({ revisionIds: z.array(Id).min(1).max(2000) });
export const DeliveryConfirmation = DeliverySelection.extend({ digest: Sha256Hex, partition: z.int().min(0).max(3).default(0) });

export async function previewDelivery(studio: Studio, projectId: string, input: z.infer<typeof DeliverySelection>) {
  getProject(studio.db, projectId);
  const revisionIds = [...new Set(input.revisionIds)].sort();
  const closure = resolveClosure(studio.db, projectId, revisionIds);
  const problems = closure.problems.map(problem => ({ code: problem.code, revisionId: problem.revisionId, requiredBy: problem.requiredBy }));
  const snapshots = [];
  const selected = new Set(revisionIds);
  const rejected = new Set(problems.map(p => p.revisionId));
  const files = new Map<string, { revisions: Set<string> }>();
  for (const revisionId of closure.revisionIds) {
    if (rejected.has(revisionId)) continue;
    const revision = getRevision(studio.db, projectId, revisionId);
    const asset = getAsset(studio.db, projectId, revision.assetId);
    if (asset.archivedAt || (selected.has(revisionId) && asset.approvedRevisionId !== revision.id)) {
      problems.push({ code: "not_approved", revisionId, requiredBy: null });
      continue;
    }
    for (const file of revision.files) {
      const item = files.get(file.sha256) ?? { revisions: new Set<string>() };
      item.revisions.add(revisionId);
      files.set(file.sha256, item);
    }
  }
  for (const revisionId of await invalidFiles(studio.blobs, files)) {
    problems.push({ code: "not_found", revisionId, requiredBy: null });
  }
  if (problems.length) return { revisionIds, digest: null, partitions: [], problems };
  for (let index = 0; index < revisionIds.length; index += 500) {
    const selection = revisionIds.slice(index, index + 500);
    const { manifest, files, report } = await buildPortablePackage(studio.db, studio.blobs, projectId, selection);
    snapshots.push({ revisionIds: selection, dependencies: report.addedDependencies, files: files.map(file => ({ path: file.path, bytes: file.bytes.length })),
      manifest: { projectId, profile: manifest.profile, schemaVersion: manifest.schemaVersion,
        entries: manifest.entries.map(entry => ({ revisionId: entry.revisionId, assetId: entry.assetId, name: entry.name })), files: manifest.files },
      contentBytes: report.totalBytes, ...(report.warnings && { warnings: report.warnings }) });
  }
  const digest = canonicalDigest({ projectId, snapshots });
  return { revisionIds, digest, partitions: snapshots, problems };
}

export async function submitDelivery(studio: Studio, projectId: string, input: z.infer<typeof DeliveryConfirmation>) {
  const preview = await previewDelivery(studio, projectId, input);
  const partition = preview.partitions[input.partition];
  if (!preview.digest || preview.digest !== input.digest || !partition) {
    throw new DomainFailure("revision_conflict", "Delivery selection changed. Preview the current approved revisions.");
  }
  return studio.db.transaction(() => {
    for (const revisionId of partition.revisionIds) {
      const revision = getRevision(studio.db, projectId, revisionId);
      const asset = getAsset(studio.db, projectId, revision.assetId);
      if (asset.approvedRevisionId !== revisionId || asset.archivedAt) throw new DomainFailure("revision_conflict", "An approved revision changed. Preview again.");
    }
    const result = requestExport(studio, projectId, { revisionIds: partition.revisionIds, profile: "portable-v1" });
    observe("export.confirmed", { exportId: result.export.id, slots: partition.revisionIds.length, created: result.created });
    return result;
  });
}

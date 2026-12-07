import type { PlanSlot, SlotOutput } from "@/contracts/asset-plan";
import { canonicalDigest } from "@/domain/canonical-json";
import { DomainFailure } from "../../errors";
import type { HandlerContext } from "../../jobs/context";
import { parseJson } from "../../util";
import type { AssetRunRequest, SlotCheckpoint } from "../planning/asset-harness";
import { upstreamOutput } from "./workspace-batches";

export type BoundInput = SlotOutput & { slotId: string; jobId: string };

export function dependencyResolver(ctx: HandlerContext, input: AssetRunRequest) {
  const bySlot = new Map<string, { ordinal: number; dependencies: string[] }>();
  if (input.batchId) {
    const row = ctx.db.get<{ snapshot_json: string }>("SELECT snapshot_json FROM workspace_batches WHERE id=:batch AND project_id=:project",
      { batch: input.batchId, project: ctx.job.project_id });
    if (!row) throw new DomainFailure("coverage_incomplete", "The frozen batch is missing.");
    const snapshot = JSON.parse(row.snapshot_json) as { logical: { planId: string; ordinal: number; slot: PlanSlot }[] };
    for (const item of snapshot.logical) if (item.planId === input.planId) bySlot.set(item.slot.id, { ordinal: item.ordinal, dependencies: item.slot.dependencies });
  }
  function source(id: string) {
    if (input.slots.includes(id)) return ctx.job.id;
    if (input.upstreamJobs?.[id]) return input.upstreamJobs[id];
    const entry = bySlot.get(id);
    if (entry && input.batchId) return ctx.db.get<{ job_id: string }>(
      "SELECT job_id FROM workspace_batch_jobs WHERE batch_id=:batch AND ordinal=:ordinal", { batch: input.batchId, ordinal: entry.ordinal })?.job_id;
  }
  function resolve(id: string, visiting: Set<string>): BoundInput | null {
    const blocked = () => new DomainFailure("coverage_incomplete", "A required upstream variant is unavailable.", { slotId: id });
    if (visiting.has(id)) throw blocked();
    const job = source(id);
    if (!job) {
      const node = bySlot.get(id);
      if (!node || node.ordinal < 0) throw blocked();
      visiting.add(id);
      for (const parent of node.dependencies) resolve(parent, visiting);
      visiting.delete(id);
      return null;
    }
    const row = ctx.db.get<{ state: string; execution_state: string | null; processed_json: string | null }>(`SELECT
      j.state,p.execution_state,p.processed_json FROM jobs j LEFT JOIN job_parts p ON p.job_id=j.id AND p.part_key=:id
      WHERE j.id=:job AND j.project_id=:project`, { id, job, project: ctx.job.project_id });
    if (parseJson<SlotCheckpoint>(row?.processed_json)?.output) {
      return { ...upstreamOutput(ctx.db, ctx.job.project_id, job, input.planId, id), slotId: id, jobId: job };
    }
    if (!row || !["queued", "running"].includes(row.state) || ["failed", "blocked", "uncertain"].includes(row.execution_state ?? "")) throw blocked();
    return null;
  }
  return (slot: PlanSlot) => {
    const inputs: BoundInput[] = [];
    let waiting: string | undefined;
    for (const id of slot.dependencies) {
      const output = resolve(id, new Set([slot.id]));
      if (!output) waiting ??= id;
      else inputs.push(output);
    }
    return { inputs, waiting };
  };
}

export function assertBoundInputs(ctx: HandlerContext, input: AssetRunRequest, dependencies: BoundInput[], frozen: string | null) {
  if (frozen && canonicalDigest(JSON.parse(frozen)) !== canonicalDigest(dependencies)) {
    throw new DomainFailure("revision_conflict", "The frozen dependency revisions changed.");
  }
  for (const dependency of dependencies) {
    const registered = upstreamOutput(ctx.db, ctx.job.project_id, dependency.jobId, input.planId, dependency.slotId);
    if (canonicalDigest(registered) !== canonicalDigest(stripBinding(dependency))) {
      throw new DomainFailure("revision_conflict", "An upstream revision changed.", { slotId: dependency.slotId });
    }
    const files = [...(dependency.auxiliary ?? [])];
    for (const file of [...files, ...(dependency.metadataSha256 ? [{ fileId: dependency.metadataFileId, sha256: dependency.metadataSha256 }] : [])]) {
      if (!file.fileId || !ctx.db.get("SELECT 1 FROM revision_files WHERE id=:id AND revision_id=:revision AND blob_sha256=:sha",
        { id: file.fileId, revision: dependency.revisionId, sha: file.sha256 })) {
        throw new DomainFailure("coverage_incomplete", "A dependency file is missing from the revision.", { slotId: dependency.slotId });
      }
    }
  }
}

function stripBinding({ slotId, jobId, ...output }: BoundInput) { return output; }

export async function verifyInputFiles(ctx: HandlerContext, dependencies: BoundInput[]) {
  for (const dependency of dependencies) {
    const hashes = [dependency.sha256, dependency.metadataSha256, ...(dependency.auxiliary ?? []).map(file => file.sha256)];
    for (const hash of hashes) {
      if (hash && !await ctx.blobs.verify(hash)) {
        throw new DomainFailure("coverage_incomplete", "An upstream file failed SHA-256 verification.", { slotId: dependency.slotId });
      }
    }
  }
}

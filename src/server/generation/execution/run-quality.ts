import { PlanSubmission, type SlotOutput } from "@/contracts/asset-plan";
import type { RepairInput } from "@/contracts/library";
import type { QualityFinding, QualityReport, RepairPlanView } from "@/contracts/library-view";
import type { z } from "zod";
import { getRevision } from "../../catalog/catalog";
import { hasBlockedMaterialLicense } from "../../catalog/library";
import { DomainFailure } from "../../errors";
import type { Studio } from "../../studio";
import { parseJson } from "../../util";
import { lookupAssetPlan, readRun, requestPlanRun } from "../planning/asset-harness";

export async function inspectRun(studio: Studio, projectId: string, jobId: string): Promise<QualityReport> {
  const run = readRun(studio, projectId, jobId);
  const { plan } = lookupAssetPlan(studio.db, projectId, run.planId);
  const executed = new Map(run.slots.map(slot => [slot.id, slot]));
  const historical = studio.db.all<{ slotId: string; output: string }>(`
    SELECT part_key AS slotId, output FROM (
      SELECT p.part_key, json_extract(p.processed_json, '$.output') AS output,
        ROW_NUMBER() OVER (PARTITION BY p.part_key ORDER BY j.rowid DESC) AS rank
      FROM jobs j JOIN job_parts p ON p.job_id = j.id
      WHERE j.project_id = :project AND j.kind = 'generation'
        AND json_extract(j.request_json, '$.planId') = :plan
        AND j.rowid < (SELECT rowid FROM jobs WHERE id = :job)
        AND json_type(p.processed_json, '$.output') = 'object'
    ) WHERE rank = 1`, { project: projectId, plan: run.planId, job: jobId });
  const priorOutputs = new Map(historical.map(row => [row.slotId, parseJson<SlotOutput>(row.output)]));
  const pending = run.job.state === "queued" || run.job.state === "running";
  const checkedBlobs = new Map<string, Promise<boolean>>();
  const silhouette = new Map<string, { slotId: string; direction: string; occupancy: number; pivotY?: number }[]>();
  function verify(sha256: string) {
    let check = checkedBlobs.get(sha256);
    if (!check) {
      check = studio.blobs.verify(sha256).catch(() => false);
      checkedBlobs.set(sha256, check);
    }
    return check;
  }
  const report = await Promise.all(plan.slots.map(async slot => {
    const findings: QualityFinding[] = [];
    const add = (code: string, evidence?: unknown) => findings.push({
      version: 1, code, severity: "blocking", slotId: slot.id, profile: slot.spec.profile, evidence,
    });
    const execution = executed.get(slot.id);
    const output = execution ? execution.artifact : priorOutputs.get(slot.id);
    if (slot.requirement === "excluded") return { slot, state: "excluded", findings };
    if (slot.blockedBy.length) add("blocked_variant", slot.blockedBy);
    if (execution?.error) add("generation_failed", execution.error);
    if (!pending && !output && !findings.length && slot.requirement === "required") add("missing_variant");
    if (output) {
      const revision = getRevision(studio.db, projectId, output.revisionId);
      if (revision.status !== "approved") add("revision_not_approved", revision.status);
      const corrupt: string[] = [];
      const referenced = studio.db.all<{ revisionId: string }>(`
        WITH RECURSIVE refs(id) AS (
          SELECT to_revision_id FROM revision_edges WHERE from_revision_id = :id AND project_id = :project
          UNION SELECT e.to_revision_id FROM revision_edges e JOIN refs r ON r.id = e.from_revision_id
          WHERE e.project_id = :project AND e.runtime = 1
        ) SELECT id AS revisionId FROM refs`,
        { id: revision.id, project: projectId });
      const files = [...revision.files];
      if (slot.engine?.id === "aseprite" && !output.sourceFiles?.some(source => files.some(file =>
        file.id === source.fileId && file.sha256 === source.sha256 && file.fileKey === "aseprite-source" && file.role === "editable-source"))) {
        add("missing_or_invalid_files", { format: "aseprite" });
      }
      for (const ref of referenced) {
        const linked = studio.db.get<{ id: string; status: string }>("SELECT id, status FROM asset_revisions WHERE id = :id AND project_id = :project",
          { id: ref.revisionId, project: projectId });
        if (!linked) add("broken_revision_reference", ref.revisionId);
        else if (linked.status !== "approved") add("revision_not_approved", ref.revisionId);
        else {
          const dependency = getRevision(studio.db, projectId, linked.id);
          files.push(...dependency.files);
          if (hasBlockedMaterialLicense(dependency.technicalReport)) add("material_license_required", ref.revisionId);
        }
      }
      for (const file of files) if (!await verify(file.sha256)) corrupt.push(file.id);
      if (corrupt.length) add("missing_or_invalid_files", [...new Set(corrupt)]);
      const metadata = revision.technicalReport as { foreground?: number; qa?: { pivot?: number[] } } | null;
      if (hasBlockedMaterialLicense(revision.technicalReport)) add("material_license_required");
      const { profile, key, variant, size } = slot.spec;
      if (profile === "character" && variant.direction && variant.action && !variant.expression && metadata?.foreground) {
        const group = `${key}:${variant.action}:${variant.outfit ?? ""}`;
        const entries = silhouette.get(group) ?? [];
        entries.push({ slotId: slot.id, direction: variant.direction, occupancy: metadata.foreground / (output.width * output.height),
          pivotY: metadata.qa?.pivot?.[1] === undefined ? undefined : metadata.qa.pivot[1] / size });
        silhouette.set(group, entries);
      }
      const frameSource = output.preview?.kind === "layers" ? output.auxiliary?.find(file => file.key === "layers") ?? output : output;
      for (const frame of output.preview?.frames ?? []) {
        const [x, y, width, height] = frame.rect;
        if (x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > frameSource.width || y + height > frameSource.height) {
          add("frame_outside_canvas", frame.name);
        }
        if (output.preview?.kind === "animation" && !(frame.durationMs && frame.durationMs > 0)) {
          add("invalid_frame_time", frame.name);
        }
      }
    }
    return { slot, state: findings.length ? "blocked" : output ? "passed" : execution ? "pending" : "not_generated", findings };
  }));
  const warnings: QualityFinding[] = [];
  for (const entries of silhouette.values()) {
    if (new Set(entries.map(entry => entry.direction)).size < 3) continue;
    const sorted = entries.map(entry => entry.occupancy).sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)]!;
    const grounded = entries.flatMap(entry => entry.pivotY === undefined ? [] : [entry.pivotY]).sort((a, b) => a - b);
    const ground = grounded.length >= 3 ? grounded[Math.floor(grounded.length / 2)] : undefined;
    for (const entry of entries) {
      if (entry.occupancy / median > 1.45 || entry.occupancy / median < 0.69 ||
          (entry.pivotY !== undefined && ground !== undefined && Math.abs(entry.pivotY - ground) > 0.08)) {
        warnings.push({ version: 1, severity: "warning", code: "direction_continuity", slotId: entry.slotId,
          profile: "character", evidence: { facing: entry.direction, foregroundRatio: entry.occupancy / median, pivotY: entry.pivotY, ground } });
      }
    }
  }
  return {
    version: 1, jobId, planId: run.planId, digest: plan.digest, state: run.job.state,
    slots: report.map(({ slot, state }) => ({ id: slot.id, profile: slot.spec.profile, label: slot.spec.variant.label,
      assetKey: slot.spec.key, assetName: slot.spec.name,
      requirement: slot.requirement, dependencies: slot.dependencies, state })),
    findings: [...report.flatMap(item => item.findings), ...warnings],
  };
}

export async function prepareRepair(studio: Studio, projectId: string, jobId: string, input: z.infer<typeof RepairInput>): Promise<RepairPlanView> {
  const report = await inspectRun(studio, projectId, jobId);
  if (report.state === "queued" || report.state === "running") {
    throw new DomainFailure("validation_failed", "Wait for the current run to finish before repairing it");
  }
  const { plan } = lookupAssetPlan(studio.db, projectId, report.planId);
  const repairable = new Set(report.findings.filter(item => item.severity === "blocking" &&
    item.code !== "material_license_required" && item.code !== "blocked_variant").map(item => item.slotId));
  for (const id of input.slotIds) {
    const slot = plan.slots.find(item => item.id === id);
    if (!slot?.engine || slot.blockedBy.length || !repairable.has(id) ||
        report.findings.some(item => item.slotId === id && item.code === "material_license_required")) {
      throw new DomainFailure("validation_failed", "Repair must target an actionable quality finding", { slotId: id });
    }
  }
  const affected = new Set(input.slotIds);
  for (const slot of plan.slots) {
    if (slot.engine && !slot.blockedBy.length && slot.requirement !== "excluded" && slot.dependencies.some(id => affected.has(id))) {
      affected.add(slot.id);
    }
  }
  const slotIds = [...affected];
  if (slotIds.length > plan.budget.maxVariants) throw new DomainFailure("budget_exceeded", "Repair exceeds the plan variant budget");
  return {
    submission: PlanSubmission.parse({ planId: report.planId, digest: plan.digest, slotIds }),
    affected: slotIds, budget: plan.budget,
    requiresChargeConfirmation: report.state === "needs_attention",
  };
}

export async function confirmRepair(studio: Studio, projectId: string, jobId: string, input: z.infer<typeof RepairInput>, key: string, publicProxy = false) {
  const draft = await prepareRepair(studio, projectId, jobId, input);
  if (draft.requiresChargeConfirmation && !input.acknowledgePossibleCharge) {
    throw new DomainFailure("validation_failed", "Confirm that a previous model call may have been charged");
  }
  return requestPlanRun(studio, projectId, draft.submission, key, publicProxy);
}

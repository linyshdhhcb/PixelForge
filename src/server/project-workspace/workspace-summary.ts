import { readJobExecution } from "../jobs/execution-time";
import type { PlanSlot, SlotOutput } from "@/contracts/asset-plan";
import type { z } from "zod";
import type { WorkspaceQuery } from "@/contracts/project-workspace";
import { getProject } from "../catalog/catalog";
import { countLibraryAssets } from "../catalog/library-membership";
import type { Db } from "../db/connection";
import { DomainFailure } from "../errors";
import { parseJson } from "../util";
import { AssetRunRequest, lookupAssetPlan, readProjectWorkspace, type RunEvent, type SlotCheckpoint } from "../generation/planning/asset-harness";
import { listBatches, readBatch } from "../generation/execution/workspace-batches";
import { voxelRevision } from "../generation/delivery-integrity";
import { releaseProgress } from "../release/release-service";
import { remainingRetryBudget } from "../jobs/retry-budget";
import type { JobRow } from "../jobs/queue";
import { readReleaseWorkspace } from "./release-workspace";

type Counts = { planned: number; generated: number; passed: number; pending: number; failed: number };
type Part = { job_id: string; part_key: string; processed_json: string | null; error_json: string | null; remote_state: string; execution_state: string|null; execution_stage: string|null; wait_for: string|null };
type Registered = { id: string; active_id: string | null; asset_id: string; status: string; number: number; predecessor_id: string | null; edit: string | null; activeBase: string | null; selectedPreview:string|null; imageWidth:number|null; imageHeight:number|null; native_id:string|null; native_hash:string|null; native_size:number|null; file_id: string | null;
  sha256: string | null; bytes: number | null; metadata_file_id: string | null; metadata_sha256: string | null; metadata_bytes: number | null };

function outputs(db: Db, projectId: string, ids: string[]) {
  const reports = db.all<Registered>(`WITH RECURSIVE descendants(id) AS (
    SELECT value FROM json_each(:ids)
    UNION
    SELECT r.id FROM asset_revisions r JOIN descendants n ON r.predecessor_id = n.id
      WHERE r.project_id = :p AND json_type(r.technical_report_json, '$.workspaceEdit') = 'object'
  ) SELECT r.id, a.approved_revision_id AS active_id, r.asset_id, r.status, r.number, r.predecessor_id,
    json_type(r.technical_report_json, '$.workspaceEdit') AS edit,
    json_extract(r.technical_report_json,'$.workspaceEdit.expectedActiveRevisionId') AS activeBase,
    json_extract(r.technical_report_json,'$.workspaceEdit.output.preview') AS selectedPreview,
    native.id AS native_id,native.blob_sha256 AS native_hash,nb.bytes AS native_size,
    json_extract(b.metadata_json,'$.width') AS imageWidth, json_extract(b.metadata_json,'$.height') AS imageHeight,
    f.id AS file_id, f.blob_sha256 AS sha256, b.bytes, m.id AS metadata_file_id,
    m.blob_sha256 AS metadata_sha256, mb.bytes AS metadata_bytes
  FROM descendants d JOIN asset_revisions r ON r.id = d.id AND r.project_id = :p
  JOIN assets a ON a.id = r.asset_id AND a.archived_at IS NULL
  LEFT JOIN revision_files f ON f.id = (SELECT x.id FROM revision_files x JOIN blobs z ON z.sha256 = x.blob_sha256
    WHERE x.revision_id = r.id AND z.mime = 'image/png' ORDER BY (x.role = 'normalized') DESC, x.idx LIMIT 1)
  LEFT JOIN blobs b ON b.sha256 = f.blob_sha256
  LEFT JOIN revision_files m ON m.revision_id = r.id AND m.file_key = 'metadata'
  LEFT JOIN blobs mb ON mb.sha256 = m.blob_sha256
  LEFT JOIN revision_files native ON native.revision_id=r.id AND native.file_key='aseprite-source'
  LEFT JOIN blobs nb ON nb.sha256=native.blob_sha256
  ORDER BY r.number`, { p: projectId, ids: JSON.stringify(ids) });
  const byId = new Map(reports.map(row => [row.id, row]));
  const children = new Map<string, Registered[]>();
  for (const row of reports) {
    if (!row.predecessor_id || !row.edit) continue;
    const branch = children.get(row.predecessor_id) ?? [];
    branch.push(row);
    children.set(row.predecessor_id, branch);
  }
  return { byId, children };
}

function applyRevision(output: SlotOutput, revision: Registered): SlotOutput {
  if (output.revisionId === revision.id) return output;
  return { ...output, width:revision.imageWidth??output.width, height:revision.imageHeight??output.height, revisionId: revision.id, fileId: revision.file_id!, sha256: revision.sha256!, bytes: revision.bytes!,
    metadataFileId: revision.metadata_file_id ?? undefined, metadataSha256: revision.metadata_sha256 ?? undefined,
    metadataBytes: revision.metadata_bytes ?? undefined,visualReview:undefined,
    preview:revision.selectedPreview?JSON.parse(revision.selectedPreview):output.preview,
    sourceFiles:revision.native_id&&revision.activeBase?[{format:"aseprite",fileId:revision.native_id,sha256:revision.native_hash!,bytes:revision.native_size!}]:undefined };
}

const counters = (): Counts => ({ planned: 0, generated: 0, passed: 0, pending: 0, failed: 0 });

export function workspaceSummary(db: Db, projectId: string, query: z.infer<typeof WorkspaceQuery>) {
  return db.transaction(() => readSummary(db, projectId, query), "deferred");
}

function readSummary(db: Db, projectId: string, query: z.infer<typeof WorkspaceQuery>) {
  const { project, plan: latest, runs } = readProjectWorkspace(db, projectId);
  // Planning jobs have no render slots. Expose their resume link separately from production runs.
  const creation = !query.batchId && !query.runId && !query.planId
    ? db.get<{ id: string; state: string }>(`SELECT id, state FROM jobs
      WHERE project_id = :project AND kind = 'generation' AND json_extract(request_json, '$.type') = 'workspace-creation/1'
      ORDER BY rowid DESC LIMIT 1`, { project: projectId }) : undefined;
  const pendingCreation = creation && ["queued", "running"].includes(creation.state);
  const projectInventory = releaseProgress(db, projectId);
  const batches = listBatches(db, projectId, false);
  const unscoped = !query.batchId && !query.runId && !query.planId;
  const history = unscoped && !projectInventory && query.history === "1" && batches.length > 1;
  const projectScope = unscoped && (projectInventory || history) ? readReleaseWorkspace(db, projectId, history) : null;
  const draftBatchId = latest?.plan.projectScope
    ? db.get<{ id: string }>(`SELECT id FROM workspace_batches WHERE project_id = :project AND state = 'draft'
      AND json_extract(snapshot_json, '$.entireProject') = 1
      AND json_extract(snapshot_json, '$.selections[0].planId') = :plan ORDER BY rowid DESC LIMIT 1`,
    { project: projectId, plan: latest.planId })?.id : undefined;
  // Resolve a link through the persisted run → batch relation. The recent-runs
  // window is for navigation and cannot define a plan's scope.
  const linkedRun = (query.runId || (!query.batchId && query.planId))
    ? db.get<{ id: string; planId: string | null; state: string; created_at: string; batchId: string | null }>(`
        SELECT j.id, json_extract(j.request_json, '$.planId') AS planId, j.state, j.created_at, b.batch_id AS batchId
        FROM jobs j LEFT JOIN workspace_batch_jobs b ON b.job_id = j.id
        WHERE j.project_id = :project AND j.kind = 'generation'
          AND (json_extract(j.request_json, '$.type') IS NULL OR json_extract(j.request_json, '$.type') = 'asset-plan/1')
          AND ${query.runId ? "j.id = :key" : "json_extract(j.request_json, '$.planId') = :key"}
        ORDER BY j.created_at DESC, j.rowid DESC LIMIT 1`,
      { key: query.runId ?? query.planId!, project: projectId }) : undefined;
  if (query.runId && (!linkedRun || (query.planId && query.planId !== linkedRun.planId) ||
      (query.batchId && query.batchId !== linkedRun.batchId))) {
    throw new DomainFailure("not_found", "Run not found in the requested scope.");
  }
  const recent = !projectScope && !query.planId && !query.runId && !query.batchId ? batches[0] : undefined;
  const batchId = query.batchId ?? linkedRun?.batchId ?? (recent && (!runs[0] || recent.createdAt >= runs[0].createdAt ||
    db.get("SELECT 1 FROM workspace_batch_jobs WHERE job_id=:id", { id: runs[0].id })) ? recent.id : null);
  const batch = batchId ? readBatch(db, projectId, batchId) : null;
  if (query.planId && batch && !batch.snapshot.selections.some(item => item.planId === query.planId)) {
    throw new DomainFailure("not_found", "Plan not found in this batch.");
  }
  const run = !batch && !projectScope ? linkedRun ?? (!query.planId ? runs.find(item => item.planId) : undefined) : undefined;
  const planId = query.planId ?? batch?.snapshot.selections[0]?.planId ?? run?.planId ?? latest?.planId;
  const plan = planId ? { planId, ...lookupAssetPlan(db, projectId, planId) } : null;
  const scopeRun = run ? db.get<Pick<JobRow, "id" | "project_id" | "request_json" | "stage" | "error_json" | "additional_model_runs">>(
    "SELECT id, project_id, request_json, stage, error_json, additional_model_runs FROM jobs WHERE id = :id", { id: run.id }) : null;
  const runInput = AssetRunRequest.safeParse(parseJson(scopeRun?.request_json)).data;
  const jobs = projectScope?.jobs ?? batch?.jobs ?? (run ? [{ id: run.id, state: run.state, ordinal: 0, error: parseJson(scopeRun?.error_json),
    stage: scopeRun?.stage ?? null, execution: readJobExecution(db, run.id) }] : []);
  const scopedSlots = batch?.snapshot.logical ?? (plan?.plan.slots
    .filter(slot => slot.requirement !== "excluded" && (!runInput || runInput.slots.includes(slot.id)))
    .map(slot => ({ id: slot.id, planId: plan.planId, slot, ordinal: 0, automatic: false })) ?? []);
  const logical = projectScope?.logical ?? scopedSlots.map(item => ({ ...item, batchId: null, cancelled: batch?.state === "cancelled" }));
  const jobIds = jobs.map(job => job.id);
  const rows = db.all<Part>(`SELECT job_id, part_key, processed_json, error_json, remote_state, execution_state, execution_stage, wait_for FROM job_parts
    WHERE job_id IN (SELECT value FROM json_each(:jobs))`, { jobs: JSON.stringify(jobIds) });
  const parts = new Map(rows.map(row => [`${row.job_id}/${row.part_key}`, row]));
  const picked = new Map(jobs.map(job => [`${"batchId" in job ? job.batchId : ""}/${job.ordinal}`, job]));
  const candidates = logical.map(logicalSlot => {
    const job = picked.get(`${logicalSlot.batchId ?? ""}/${logicalSlot.ordinal}`);
    const part = job && parts.get(`${job.id}/${logicalSlot.slot.id}`);
    return { ...logicalSlot, job, part, original: part?.error_json ? null : parseJson<SlotCheckpoint>(part?.processed_json)?.output ?? null };
  });
  const { byId, children } = outputs(db, projectId, candidates.flatMap(row => row.original?.revisionId ? [row.original.revisionId] : []));
  // A rejected specification can be resubmitted under another profile. Keep
  // its failed attempt in the batch, but count the later published slot once.
  const published = new Set<string>();
  const assets = new Set<string>();
  const records = !history ? candidates : candidates.reverse().filter(row => {
    const output = row.original;
    if (!output || !byId.get(output.revisionId)?.file_id) return row.ordinal >= 0 || !published.has(row.slot.id);
    published.add(row.slot.id);
    if (assets.has(output.assetId)) return false;
    assets.add(output.assetId);
    return true;
  }).reverse();
  const editing = new Set(db.all<{ asset_id: string }>(`SELECT p.asset_id FROM workspace_revision_plans p JOIN jobs j ON j.id = p.job_id
    WHERE p.project_id = :p AND j.state IN ('queued', 'running')`, { p: projectId }).map(row => row.asset_id));
  const totals = counters();
  const groupIndex = new Map<string, Counts & { id: PlanSlot["spec"]["profile"]; fileIds: string[] }>();
  const blocked = new Set<string>();
  const scopeKey = (plan: string, slot: string) => projectScope && !history ? slot : plan + "/" + slot;
  for (const { planId, slot, job, part, original, ordinal } of records) {
    if (original && byId.get(original.revisionId)?.file_id) continue;
    if (original || slot.blockedBy.length || (projectScope && ordinal < 0) || slot.dependencies.some(dep => blocked.has(scopeKey(planId, dep))) ||
        ["failed","blocked","uncertain"].includes(part?.execution_state ?? "") ||
        job && ["failed","needs_attention","cancelled"].includes(job.state)) blocked.add(scopeKey(planId, slot.id));
  }
  const outputsBySlot = new Set(records.filter(row => row.original && byId.get(row.original.revisionId)?.file_id)
    .map(row => scopeKey(row.planId, row.slot.id)));
  const variants = records.map(({ id, planId: originPlan, slot, job, part, original, automatic, ordinal, batchId, cancelled }) => {
    const first = original && byId.get(original.revisionId);
    let approved: Registered | null = first?.status === "approved" ? first : null;
    let hasCandidate = false;
    const queue = first ? [first] : [];
    for (const revision of queue) {
      // Promoting an earlier approved edit changes the active pointer, not its number.
      // Keep historical batches scoped to their own original and edit descendants.
      if (revision.status === "approved" && (revision.id === revision.active_id ||
          !approved || (approved.id !== approved.active_id && revision.number >= approved.number))) approved = revision;
      if (revision.status === "candidate" && (revision.activeBase??revision.predecessor_id) === revision.active_id) hasCandidate = true;
      queue.push(...(children.get(revision.id) ?? []));
    }
    const artifact = original && first?.file_id
      ? slot.spec.production === "voxel-static"
        ? voxelRevision(db, projectId, original.assetId, first.active_id ?? first.id, original.title)
        : applyRevision(original, approved?.file_id ? approved : first)
      : null;
    // The active pointer drives delivery. The batch history still needs the exact approved version it produced.
    const originalVoxel = artifact?.modelFiles && original && original.revisionId !== artifact.revisionId
      ? voxelRevision(db, projectId, original.assetId, original.revisionId, original.title, slot) : null;
    const waitingFor = part?.wait_for ?? slot.dependencies.find(dep =>
      blocked.has(scopeKey(originPlan, dep)) || (batch || batchId || job) && !outputsBySlot.has(scopeKey(originPlan, dep)));
    const status = artifact ? approved ? "passed" : "pending"
      : cancelled || job?.state === "cancelled" ? "cancelled"
      : original || slot.blockedBy.length || (projectScope && ordinal < 0) || part?.execution_state === "blocked" || waitingFor && blocked.has(scopeKey(originPlan, waitingFor)) ? "blocked"
      : part?.execution_state === "uncertain" || part?.remote_state === "uncertain" ? "needs_attention"
      : part?.error_json || job?.state === "failed" ? "failed"
      : job?.state === "needs_attention" ? "blocked"
      : waitingFor || part?.execution_state === "waiting" ? "waiting" : part?.execution_state === "backoff" ? "backoff"
      : job?.state === "running" && (part?.execution_state === "running" || !part?.execution_state && part?.remote_state === "sending") ? "running" : "queued";
    const group = groupIndex.get(slot.spec.profile) ?? { ...counters(), id: slot.spec.profile, fileIds: [] };
    groupIndex.set(slot.spec.profile, group);
    for (const count of [totals, group]) {
      count.planned++;
      if (artifact) count.generated++;
      if (status === "passed") count.passed++;
      if (status === "pending" || hasCandidate) count.pending++;
      if (status === "failed" || status === "blocked" || status === "needs_attention") count.failed++;
    }
    if (artifact && group.fileIds.length < 4 && !group.fileIds.includes(artifact.fileId)) group.fileIds.push(artifact.fileId);
    return { id, planId: originPlan, slot, status, artifact, originalRevisionId: original?.revisionId ?? null,
      ...(originalVoxel && { originalVoxel }), hasCandidate, editing: Boolean(artifact && editing.has(artifact.assetId)), automatic,
      stage: part?.execution_stage ?? null, waitingFor: waitingFor ?? null, runId: job?.id ?? null, ...(batchId && { batchId }),
      error: original && !artifact ? { code: "coverage_incomplete", message: "The published asset is archived or its revision is unavailable." }
        : parseJson(part?.error_json) };
  });
  const production = { ready: 0, running: 0, waiting: 0, backoff: 0, needsAttention: 0, blocked: 0, failed: 0, published: 0 };
  for (const variant of variants) {
    if (variant.artifact) production.published++;
    else if (variant.status === "queued") production.ready++;
    else if (variant.status === "needs_attention") production.needsAttention++;
    else if (variant.status === "running" || variant.status === "waiting" || variant.status === "backoff" ||
      variant.status === "blocked" || variant.status === "failed") production[variant.status]++;
  }
  const events = db.all<{ seq: number; job_id: string; kind: string; slot_id: string | null; details_json: string | null; created_at: string }>(`
    SELECT seq, job_id, kind, slot_id, details_json, created_at FROM asset_plan_events
    WHERE job_id IN (SELECT value FROM json_each(:jobs)) ORDER BY seq DESC LIMIT 30`, { jobs: JSON.stringify(jobIds) })
    .map((row): RunEvent => ({ seq: row.seq, jobId: row.job_id, kind: row.kind, slotId: row.slot_id, details: parseJson(row.details_json), createdAt: row.created_at }));
  const cover = db.get<{ id: string }>(`SELECT f.id FROM assets a JOIN revision_files f ON f.revision_id = a.approved_revision_id
    JOIN blobs b ON b.sha256 = f.blob_sha256 WHERE a.project_id = :p AND a.archived_at IS NULL AND b.mime = 'image/png'
    AND EXISTS (SELECT 1 FROM asset_tags t WHERE t.asset_id = a.id AND t.tag = 'cover') ORDER BY a.updated_at DESC LIMIT 1`, { p: projectId });
  const running = Boolean(projectScope?.running || batch && ["queued", "running"].includes(batch.state)) || jobs.some(job => ["running", "queued"].includes(job.state));
  const next = projectScope && running ? "production" : !plan || !jobs.length ? "scope" : running || totals.failed && !totals.generated ? "production"
    : totals.pending ? "review" : totals.passed ? "delivery" : "production";
  const libraryAssetCount = countLibraryAssets(db, projectId);
  const stoppedRun = !batch && run && ["failed", "needs_attention"].includes(run.state) ? scopeRun : null;
  return { project, latest, draftBatchId, history, ...(creation && (pendingCreation || ["failed", "needs_attention"].includes(creation.state)) && { creation }),
    plan: plan && { planId: plan.planId, plan: plan.plan, locale: plan.locale },
    batch: batch && { id: batch.id, state: batch.state, execution: batch.execution, createdAt: batch.createdAt, traceId: batch.traceId, error: batch.error,
      concurrencyPeak: batch.concurrencyPeak, retryableJobIds: batch.retryableJobIds, chargeRisk: batch.chargeRisk, retryBudgets: batch.retryBudgets,
      reservedModelRuns: batch.snapshot.reservedModelRuns, reservedBytes: batch.snapshot.reservedBytes, chunkCount: batch.snapshot.chunks.length },
    production, coverage: {
      confirmed: projectScope || batch || run ? records.filter(item => item.ordinal >= 0).length : 0,
      unsupported: records.filter(item => item.slot.blockedBy.length > 0).length,
      published: totals.generated, remaining: totals.planned - totals.generated,
    },
    batches, jobs, runs, variants, groups: [...groupIndex.values()],
    totals, projectInventory, wholeProject: Boolean(projectScope), projectBrief: projectScope?.brief ?? null, projectExecution: projectScope?.execution ?? null,
    recoveryBatches: projectScope?.recoveryBatches ?? [],
    libraryAssetCount, retryBudget: stoppedRun ? remainingRetryBudget(db, stoppedRun) : null,
    events, coverFileId: cover?.id ?? db.get<{id:string}>(`SELECT f.id
      FROM revision_set_heads h JOIN revision_sets s ON s.project_id=h.project_id AND s.id=h.active_id
      JOIN json_each(s.manifest_json,'$.entries') e JOIN revision_files f
      ON f.project_id=h.project_id AND f.revision_id=json_extract(e.value,'$.id') AND f.file_key='prop'
      WHERE h.project_id=:p AND json_extract(e.value,'$.slot')='set:layout' LIMIT 1`,{p:projectId})?.id ?? null, running, next };
}

export type WorkspaceSummary = ReturnType<typeof workspaceSummary>;

import path from "node:path";
import { readFileSync } from "node:fs";
import { lookupAssetPlan, readRun } from "@/server/generation/planning/asset-harness";
import { inspectRun } from "@/server/generation/execution/run-quality";
import { ensure, errorTag, save, sha, type Unit } from "./base";
import type { Bench } from "./live";
import { archive, type Media } from "./media";

function usage(ctx: Bench, p: string) {
  const events = ctx.studio.db.all<{
    name: string;
    duration_ms: number | null;
    attributes_json: string;
    occurred_at: string;
  }>(
    "SELECT name,duration_ms,attributes_json,occurred_at FROM observability_events WHERE project_id=:p AND (name LIKE 'model.%' OR name LIKE 'aseprite.%' OR name IN ('slot.render','slot.inspect','slot.publish','slot.correcting','slot.corrected','slot.refined')) ORDER BY occurred_at,rowid",
    { p },
  );
  const calls = events.map((e) => {
    const a = JSON.parse(e.attributes_json ?? "{}");
    return {
      event: e.name,
      at: e.occurred_at,
      ms: e.duration_ms,
      outcome: a.outcome,
      reason: a.reason ?? a.failureKind,
      issueCode: a.issueCode,
      submissionAttempts: a.submissionAttempts,
      modelFingerprint: a.modelFingerprint,
      inputTokens: a.inputTokens ?? null,
      outputTokens: a.outputTokens ?? null,
    };
  });
  const n = (e: string) => calls.filter((c) => c.event === e).length;
  const acp = n("model.acp_prompt"),
    sessions = n("model.session"),
    reviews = n("aseprite.visual_review");
  return {
    sessions,
    acp,
    correctionPrompts: Math.max(0, acp - sessions),
    reviews,
    correctionRounds: n("slot.correcting"),
    corrected: n("slot.corrected"),
    adoptedPatches: n("slot.refined"),
    total: acp + reviews + n("model.request"),
    price: null,
    calls,
  };
}

export async function collect(ctx: Bench, u: Unit) {
  const { studio, run, dir } = ctx;
  const e = run.units[u.key];
  ensure(e?.jobId, "missing_execution");
  const { jobId, projectId } = e;
  const frozen = run.frozen[u.item.id]!;
  const { plan } = lookupAssetPlan(studio.db, projectId, e.planId);
  ensure(plan.digest === e.digest, "plan_changed");
  const job = studio.queue.getForProject(projectId, jobId);
  const attempts = studio.db.all<{ id: string; started_at: string; finished_at: string | null }>(
    "SELECT id,started_at,finished_at FROM job_attempts WHERE job_id=:jobId ORDER BY started_at",
    { jobId },
  );
  const result = readRun(studio, projectId, jobId);
  const qa = await inspectRun(studio, projectId, jobId);
  const media: Media[] = [];
  const issues: string[] = [];
  const slots = result.slots.map((s) => ({
    id: s.id,
    execution: s.executionState,
    remote: s.remoteState,
    stage: s.effectStage,
    qa: qa.slots.find((t) => t.id === s.id)?.state,
    error: (s.error as { code?: string } | null)?.code,
  }));
  for (const slot of result.slots) {
    const output = slot.artifact;
    const stage = slot.effectStage ?? "main";
    ensure(/^[a-z]+$/.test(stage) && !media.some((m) => m.stage === stage), "stage_invalid");
    if (!output) {
      issues.push(stage + ".missing");
      continue;
    }
    const record: Media = {
      assetId: output.assetId,
      revisionId: output.revisionId,
      fileId: output.fileId,
      files: {},
      stage,
      png: stage + ".png",
      frames: [],
      playback: "unknown",
    };
    media.push(record);
    try {
      await archive(ctx, u, stage, output, record);
    } catch (error) {
      issues.push(stage + "." + errorTag(error));
    }
  }
  const sequence = media.find((m) => m.stage === "sequence");
  if (sequence) {
    const parts = ["charge", "release", "impact", "dissipate"].map((stage) => media.find((m) => m.stage === stage));
    if (
      !parts.every(Boolean) ||
      JSON.stringify(parts.flatMap((m) => m?.sourceFrames ?? [])) !== JSON.stringify(sequence.sourceFrames) ||
      JSON.stringify(parts.flatMap((m) => m?.frames.map((f) => f.durationMs) ?? [])) !==
        JSON.stringify(sequence.frames.map((f) => f.durationMs))
    )
      issues.push("assembly_mismatch");
  }
  if (job.state !== "succeeded") issues.push(job.state);
  if (slots.length !== e.slotIds.length || slots.some((s) => s.qa !== "passed")) issues.push("quality");
  const folder = path.join(dir, u.key);
  const start = attempts[0]?.started_at;
  const data = {
    ...e,
    environment: run.environment,
    run: run.name,
    unitId: u.item.id,
    route: u.route,
    version: run.version,
    identity: run.identity,
    setDigest: run.setDigest,
    modelServed: null,
    seed: null,
    caseHash: sha(readFileSync(path.join(folder, "spec.json"))),
    specApproval: run.approved[u.item.id],
    promptHash: frozen.promptHash,
    planProject: frozen.baseProject,
    originalPlan: frozen.planId,
    planningNotes: frozen.notes,
    planningError: frozen.error,
    planningMs: frozen.elapsedMs,
    planning: usage(ctx, frozen.baseProject),
    generation: usage(ctx, projectId),
    playback: u.item.playback,
    attempts,
    finished: job.finished_at,
    elapsedMs: job.finished_at && start ? Date.parse(job.finished_at) - Date.parse(start) : null,
    state: job.state,
    error: job.error_json ? JSON.parse(job.error_json).code : null,
    slots,
    revisions: media,
    quality: qa.state,
    findings: qa.findings.map((f) => f.code),
    issues,
    technical: !issues.length,
  };
  save(path.join(folder, "case.json"), data);
  console.log(u.key, job.state, "artifacts", media.length, "issues", issues.join(",") || "none");
  return data;
}
export type Result = Awaited<ReturnType<typeof collect>>;

"use client";
import { uiText } from "../../../shared/i18n/locale";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { PlanIR } from "../../../../src/contracts/asset-plan";
import { AssetPlanPanel, isRunnable } from "../scope/asset-plan-panel";
import { copy } from "../../../shared/copy/prop-copy";
import { startProjectPlanning, useProjectPlanning } from "../../projects/project-planning";
import { studioCopy } from "../../../shared/copy/studio-copy";
import { StudioIcon } from "../../../shared/ui/studio-icon";
import { StudioSteps, goToStage, stageFromHash, stageLink } from "./stage-navigation";
import { StudioRunPanel, legacyArtifact } from "./legacy-run-panel";
import { RunPicker } from "../production/run-picker";
import type { RunSummary, Job, Slot, RunEvent } from "../production/run-types";
import { StudioDelivery } from "./legacy-delivery";
import type { JobRef, Project } from "../../projects/project-session";
import { api, post } from "../../../shared/api-client";
import type { Inspection, RunRef } from "../asset-detail";
import type { QualityReport } from "../../../../src/contracts/library-view";
import { useWorkspace } from "../../../shared/layout/app-shell";

type Prepared = { planId: string; plan: PlanIR; model: string | null; changes: { affected: string[]; removed: string[] } | null };
type Workspace = { project: Project; plan: Prepared | null; runs: RunSummary[] };
type ErrorCopy = "requestError" | "budgetExceeded" | "changedPlan";

function selectSlots(plan: PlanIR, current: ReadonlySet<string>, ids: string[], checked: boolean) {
  const selected = new Set(current);
  for (const id of ids) checked ? selected.add(id) : selected.delete(id);
  if (checked) {
    for (const slot of [...plan.slots].reverse()) {
      if (selected.has(slot.id)) for (const dependency of slot.dependencies) selected.add(dependency);
    }
  } else {
    for (const slot of plan.slots) {
      if (slot.dependencies.some(id => !selected.has(id))) selected.delete(slot.id);
    }
  }
  return selected;
}

export function PropWorkbench({ projectId }: { projectId: string }) {
  const { locale, hash, localTools } = useWorkspace();
  const planning = useProjectPlanning(projectId);
  const completedPlanId = planning?.state === "completed" ? planning.planId : null;
  const [restoredFor, setRestoredFor] = useState<string | null>(null);
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  const [jobRef, setJobRef] = useState<JobRef | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [projectInfo, setProjectInfo] = useState<Project | null>(null);
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [runPlanId, setRunPlanId] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(true);
  const [restoreFailed, setRestoreFailed] = useState(false);
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const [busy, setBusy] = useState<"submit" | "job" | null>(null);
  const [error, setError] = useState<ErrorCopy | null>(null);
  const [offline, setOffline] = useState(false);
  const [focusedAsset, setFocusedAsset] = useState<string | null>(null);
  const [qualityResult, setQualityResult] = useState<{ jobId: string; value: Inspection } | null>(null);
  const [qualityAttempt, setQualityAttempt] = useState(0);
  const submission = useRef<{ selection: string; key: string } | null>(null);
  const panelStart = useRef<HTMLDivElement>(null);
  const t = copy[locale];
  const ui = studioCopy[locale];

  function showPlan(next: Prepared) {
    setPrepared(next);
    setSelection(selectSlots(next.plan, new Set(), next.plan.slots.filter(slot =>
      isRunnable(slot) && slot.requirement === "required").map(slot => slot.id), true));
  }

  useEffect(() => {
    const controller = new AbortController();
    setRestoring(true);
    setRestoreFailed(false);
    void api<Workspace>(`/api/v1/projects/${projectId}/generation/workspace`, { signal: controller.signal }).then(workspace => {
      if (controller.signal.aborted) return;
      setProjectInfo(workspace.project);
      setRuns(workspace.runs);
      if (workspace.plan) showPlan(workspace.plan);
      const latest = workspace.runs[0];
      if (latest) openRun({ projectId, statusUrl: latest.statusUrl }, latest.planId);
    }).catch(() => {
      if (!controller.signal.aborted) setRestoreFailed(true);
    }).finally(() => {
      if (!controller.signal.aborted) {
        setRestoredFor(completedPlanId);
        setRestoring(false);
      }
    });
    return () => controller.abort();
  }, [projectId, restoreAttempt, completedPlanId]);

  useEffect(() => {
    if (!jobRef) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const { job: current, slots: currentSlots, events: currentEvents, planId } =
          await api<{ job: Job; slots?: Slot[]; events?: RunEvent[]; planId?: string }>(jobRef.statusUrl, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setOffline(false);
        setJob(current);
        setSlots(currentSlots ?? []);
        setEvents(currentEvents ?? []);
        setRunPlanId(planId ?? null);
        setRuns(items => items.map(item => item.id === current.id ? { ...item, state: current.state } : item));
        if (current.state === "queued" || current.state === "running") timer = setTimeout(poll, 500);
      } catch (failure) {
        if (controller.signal.aborted) return;
        if (failure instanceof Error && failure.message === "not_found") {
          setError("requestError");
          setJobRef(null);
          setJob(null);
          setSlots([]);
          setEvents([]);
          return;
        }
        setOffline(true);
        timer = setTimeout(poll, 1500);
      }
    };
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [jobRef]);

  async function generate() {
    if (!prepared || busy || !selection.size) return;
    const { planId, plan } = prepared;
    const slotIds = plan.slots.filter(slot => selection.has(slot.id)).map(slot => slot.id);
    const selectionKey = [planId, ...slotIds].join(" ");
    if (submission.current?.selection !== selectionKey) submission.current = { selection: selectionKey, key: crypto.randomUUID() };
    setBusy("submit");
    setError(null);
    try {
      const { statusUrl, jobId } = await post<{ statusUrl: string; jobId: string }>(`/api/v1/projects/${projectId}/generation/asset-runs`,
        { planId, digest: plan.digest, slotIds }, submission.current.key);
      const reference = { projectId, statusUrl };
      setRuns(items => [{ id: jobId, planId, statusUrl, state: "queued", createdAt: new Date().toISOString() },
        ...items.filter(item => item.id !== jobId)]);
      openRun(reference, planId);
      goToStage("run");
    } catch (failure) {
      const code = failure instanceof Error ? failure.message : "";
      setError(code === "budget_exceeded" ? "budgetExceeded" : code === "revision_conflict" ? "changedPlan" : "requestError");
    }
    finally { setBusy(null); }
  }

  function openRun(reference: JobRef, planId: string | null) {
    setJob(null);
    setSlots([]);
    setEvents([]);
    setPreviewId(null);
    setQualityResult(null);
    setOffline(false);
    setRunPlanId(planId);
    setJobRef(reference);
  }

  async function jobAction(action: "retry" | "cancel") {
    if (!jobRef || !job || busy) return;
    const acknowledgePossibleCharge = action === "retry" && Boolean(job.actions.retryMayCharge);
    if (acknowledgePossibleCharge && !window.confirm(t.retryCharge)) return;
    setBusy("job");
    setError(null);
    try {
      const current = await post<{ job: Job }>(`/api/v1/projects/${jobRef.projectId}/jobs/${job.id}/${action}`,
        action === "retry" ? { acknowledgePossibleCharge } : {});
      setJob(current.job);
      setQualityResult(null);
      setJobRef({ ...jobRef });
    } catch { setError("requestError"); }
    finally { setBusy(null); }
  }

  const active = Boolean(jobRef && (!job || job.state === "queued" || job.state === "running"));
  const waitingForPlan = planning?.state === "pending" || restoredFor !== completedPlanId;
  const planFailure = planning?.state === "failed" ? planning : null;
  const reviewPlan = waitingForPlan || planFailure || (completedPlanId && restoreFailed) ? null : prepared;
  const hasOutput = slots.some(slot => slot.artifact) || Boolean(legacyArtifact(job));
  const reachable = hasOutput ? 2 : jobRef ? 1 : 0;
  const completed = jobRef && (!prepared || prepared.planId === runPlanId) ? hasOutput && !active ? 2 : 1 : 0;
  const stage = stageFromHash(hash) ?? (waitingForPlan || planFailure ? "review" : active ? "run" : prepared && prepared.planId !== runPlanId ? "review"
    : hasOutput ? "delivery" : jobRef ? "run" : "review");
  const qualityUrl = jobRef?.statusUrl.includes("/generation/asset-runs/") ? jobRef.statusUrl : undefined;
  const inspectJobId = job?.id;
  const inspectState = job?.state;

  useEffect(() => {
    if (!qualityUrl || !inspectJobId || inspectState === "queued" || inspectState === "running") return;
    const controller = new AbortController();
    void api<QualityReport>(`${qualityUrl}/qa`, { signal: controller.signal }).then(report => {
      if (!controller.signal.aborted) setQualityResult({ jobId: inspectJobId, value: { report } });
    }, () => {
      if (!controller.signal.aborted) setQualityResult({ jobId: inspectJobId, value: { failed: true } });
    });
    return () => controller.abort();
  }, [qualityUrl, inspectJobId, inspectState, qualityAttempt]);

  const editBriefUrl = `/?project=${encodeURIComponent(projectId)}#create`;
  const currentRunState = job?.state ?? runs.find(run => run.statusUrl === jobRef?.statusUrl)?.state;
  const picker = <RunPicker runs={runs} value={jobRef?.statusUrl}
    disabled={Boolean(busy) || currentRunState === "queued" || currentRunState === "running"} locale={locale} t={t} ui={ui}
    select={url => {
      const next = runs.find(item => item.statusUrl === url);
      if (next) openRun({ projectId, statusUrl: next.statusUrl }, next.planId);
    }} />;

  useEffect(() => {
    const pane = panelStart.current;
    if (!pane) return;
    const heading = pane.querySelector<HTMLElement>("#spec-title, #history-title, #preview-title");
    const focused = document.activeElement;
    if (!focused || focused === document.body || pane.closest("main")?.contains(focused)) {
      heading?.setAttribute("tabindex", "-1");
      heading?.focus({ preventScroll: true });
    }
    pane.closest("main")?.scrollIntoView({ block: "start" });
  }, [stage]);

  const currentRun = runs.find(run => run.statusUrl === jobRef?.statusUrl);
  const coverage = qualityResult?.jobId === job?.id ? qualityResult?.value ?? {} : {};
  const blocked = new Set(coverage.report?.findings.filter(item => item.severity === "blocking").map(item => item.slotId));
  const needsRepair = slots.some(slot => slot.error) || blocked.size > 0;
  const canDownload = slots.some(slot => slot.artifact && !blocked.has(slot.id)) || Boolean(legacyArtifact(job));
  const headingStatus = stage === "review" && (waitingForPlan || planFailure) ? undefined : active ? ui.generating
    : stage === "review" && prepared && prepared.planId !== runPlanId ? ui.awaitingReview
    : needsRepair ? ui.needsRepair : canDownload ? ui.deliverable : job ? (job.state === "running" ? t.process : t[job.state])
      : prepared ? ui.awaitingReview : undefined;
  const tone = active ? "neutral" : needsRepair || headingStatus === ui.awaitingReview || job?.state === "needs_attention" ? "warning"
    : canDownload ? "good" : "neutral";
  const registerRepair = (run: RunRef, planId: string) => {
    setRuns(items => [{ id: run.jobId, planId, statusUrl: run.statusUrl, state: "queued", createdAt: new Date().toISOString() },
      ...items.filter(item => item.id !== run.jobId)]);
    openRun({ projectId, statusUrl: run.statusUrl }, planId);
  };

  return (
    <main className="pf-studio pf-studio-main pf-project-detail">
      <a className="pf-detail-skip" href="#project-stage" onClick={event => {
        event.preventDefault();
        panelStart.current?.focus();
      }}>{ui.skip}</a>
      <header className="pf-detail-hero">
        <div className="pf-detail-hero-content">
          <div className="pf-detail-breadcrumb">
            <Link href="/studio"><StudioIcon name="folder" />{ui.title}</Link>
            <StudioIcon name="chevron-right" />
            <span>{projectInfo?.name ?? ui.restoring}</span>
          </div>
          <div className="pf-detail-heading">
            <h1>{projectInfo?.name ?? ui.title}</h1>
            {headingStatus && <span className="pf-detail-status" data-tone={tone}>
              <StudioIcon name={tone === "good" ? "check-round" : tone === "warning" ? "alert" : "clock"} />{headingStatus}
            </span>}
          </div>
          {reviewPlan && <p>{ui.projectSummary(reviewPlan.plan.intent.assets.length, reviewPlan.plan.slots.length)}</p>}
        </div>
        <div className="pf-detail-hero-actions">
          {localTools && <Link className="outline" href={"/studio/logs?" + new URLSearchParams({ project: projectId,
            ...(stage === "run" && job && { jobId: job.id }) })}><StudioIcon name="pipeline" />
            {uiText(locale, "执行日志", "Execution logs")}</Link>}
          {stage === "review" ? <>
            {!waitingForPlan && <Link className="outline" href={editBriefUrl}><StudioIcon name="edit" />{ui.editBrief}</Link>}
            {reviewPlan && <button type="button" className="primary" disabled={Boolean(busy || active) || !selection.size} onClick={() => void generate()}>
              <StudioIcon name="run" />{busy === "submit" ? t.sending : t.generate}
            </button>}
          </> : stage === "run" ? <>
            <a className="outline" href="#plan" onClick={event => stageLink(event, "review")}><StudioIcon name="clipboard" />{ui.viewPlan}</a>
            {canDownload && <a className="primary" href="#results" onClick={event => stageLink(event, "delivery")}><StudioIcon name="image" />{ui.viewResults}</a>}
          </> : <>
            <Link className="outline" href={editBriefUrl}><StudioIcon name="edit" />{ui.editBrief}</Link>
            {canDownload && <a className="primary" href="#download"><StudioIcon name="download" />{ui.downloadAsset}</a>}
          </>}
        </div>
      </header>
      <StudioSteps t={ui} current={stage} reachable={reachable} completed={completed} />
      {restoreFailed && !waitingForPlan && !planFailure && <div className="pf-studio-alert" role="alert">{ui.restoreFailed}
        <button type="button" className="outline" onClick={() => setRestoreAttempt(value => value + 1)}>{ui.tryAgain}</button>
      </div>}
      {error && <p className="pf-studio-alert error" role="alert">{t[error]}</p>}
      <div ref={panelStart} className="pf-stage" id="project-stage" tabIndex={-1}>
        {stage === "review" && (reviewPlan
          ? <AssetPlanPanel plan={reviewPlan.plan} changes={reviewPlan.changes} selected={selection} disabled={Boolean(busy || active)} t={t} ui={ui}
            model={reviewPlan.model} focused={focusedAsset} onFocus={setFocusedAsset}
            onSelect={(ids, checked) => setSelection(current => selectSlots(reviewPlan.plan, current, ids, checked))} />
          : <section className="pf-studio-panel" id="plan" aria-labelledby="spec-title">
            <div className="pf-stage-heading"><h2 id="spec-title">{t.confirm}</h2></div>
            <div className="pf-stage-empty">
              {waitingForPlan ? <p role="status">{ui.planningAssets}</p> : planFailure ? <>
                <p role="alert">{t[planFailure.error]}</p>
                {planFailure.error !== "unsupported" && <button className="primary" type="button"
                  onClick={() => startProjectPlanning(projectId, planFailure.brief)}>{ui.retryPlanning}</button>}
                {planFailure.error === "modelMissing" && <Link className="outline" href="/settings">{ui.openModelSettings}</Link>}
              </> : <>
                {!restoreFailed && <p role={restoring ? "status" : undefined}>{restoring ? ui.restoring : ui.noPlan}</p>}
                {!restoring && !restoreFailed && <Link className="primary" href={editBriefUrl}>{ui.editBrief}</Link>}
              </>}
            </div>
          </section>
        )}
        {stage === "run" && <StudioRunPanel projectId={projectId} job={job} slots={slots} events={events}
          offline={offline} active={active} busy={Boolean(busy)} restoring={restoring} currentRun={currentRun}
          hasOutput={hasOutput} onAction={jobAction} picker={picker} quality={coverage} runUrl={qualityUrl}
          refreshQuality={() => setQualityAttempt(attempt => attempt + 1)} onRepair={registerRepair} t={t} ui={ui} />}
        {stage === "delivery" && <StudioDelivery projectId={projectId} job={job} slots={slots} previewId={previewId} select={setPreviewId}
          hasRun={Boolean(jobRef)} loading={restoring || Boolean(jobRef && !job)} picker={picker} quality={coverage} t={t} ui={ui} />}
      </div>
    </main>
  );
}

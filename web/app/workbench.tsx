"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { PlanIR } from "../../src/contracts/asset-plan";
import { AssetPlanPanel, isRunnable } from "./asset-plan-panel";
import { copy } from "./prop-copy";
import { studioCopy } from "./studio-copy";
import { StudioIcon, StudioSteps, goToStage, stageFromHash } from "./studio-shell";
import { StudioRunPanel, RunPicker, legacyArtifact, type RunSummary, type Job, type Slot, type RunEvent } from "./studio-runs";
import { StudioDelivery } from "./studio-delivery";
import type { JobRef, Project } from "./studio-session";
import { api, post } from "./workspace-api";
import { RunQualityPanel } from "./run-quality-panel";
import { useWorkspace } from "./workspace-shell";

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
  const { locale, hash } = useWorkspace();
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
      if (!controller.signal.aborted) setRestoring(false);
    });
    return () => controller.abort();
  }, [projectId, restoreAttempt]);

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
      setJobRef({ ...jobRef });
    } catch { setError("requestError"); }
    finally { setBusy(null); }
  }

  const active = Boolean(jobRef && (!job || job.state === "queued" || job.state === "running"));
  const hasOutput = slots.some(slot => slot.artifact) || Boolean(legacyArtifact(job));
  const reachable = hasOutput ? 2 : jobRef ? 1 : 0;
  const completed = jobRef && (!prepared || prepared.planId === runPlanId) ? hasOutput && !active ? 2 : 1 : 0;
  const stage = stageFromHash(hash) ?? (active ? "run" : prepared && prepared.planId !== runPlanId ? "review"
    : hasOutput ? "delivery" : jobRef ? "run" : "review");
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
    const heading = pane.querySelector<HTMLElement>("h2");
    const focused = document.activeElement;
    if (!focused || focused === document.body || pane.closest("main")?.contains(focused)) {
      heading?.setAttribute("tabindex", "-1");
      heading?.focus({ preventScroll: true });
    }
    pane.closest("main")?.scrollIntoView({ block: "start" });
  }, [stage]);

  return (
    <main className="pf-studio pf-studio-main">
      <header className="pf-studio-heading">
        <h1>{ui.title}</h1>
        <p className="pf-studio-project">
          <StudioIcon name="folder" /><span>{ui.project}</span><strong>{projectInfo?.name ?? "…"}</strong>
          <Link className="pf-studio-switch" href="/studio#plan">{ui.switchProject}</Link>
          <Link className="pf-studio-switch" href={`/library?project=${encodeURIComponent(projectId)}`}>{locale === "zh-CN" ? "资产库" : "Asset library"}</Link>
        </p>
      </header>
      <StudioSteps t={ui} current={stage} reachable={reachable} completed={completed} />
      {restoreFailed && <div className="pf-studio-alert" role="alert">{ui.restoreFailed}
        <button type="button" className="outline" onClick={() => setRestoreAttempt(value => value + 1)}>{ui.tryAgain}</button>
      </div>}
      {error && <p className="pf-studio-alert error" role="alert">{t[error]}</p>}
      <div ref={panelStart} className="pf-stage">
        {stage === "review" && (prepared
          ? <AssetPlanPanel plan={prepared.plan} changes={prepared.changes} selected={selection} disabled={Boolean(busy || active)} t={t} ui={ui}
            model={prepared.model} editBriefUrl={editBriefUrl} submitting={busy === "submit"} onGenerate={generate}
            onSelect={(ids, checked) => setSelection(current => selectSlots(prepared.plan, current, ids, checked))} />
          : <section className="pf-studio-panel" id="plan" aria-labelledby="spec-title">
            <div className="pf-stage-heading"><h2 id="spec-title">{t.confirm}</h2></div>
            <div className="pf-stage-empty">
              <p role={restoring ? "status" : undefined}>{restoring ? ui.restoring : ui.noPlan}</p>
              {!restoring && !restoreFailed && <Link className="primary" href={editBriefUrl}>{ui.editBrief}</Link>}
            </div>
          </section>
        )}
        {stage === "run" && <StudioRunPanel job={job} slots={slots} events={events} offline={offline} active={active} busy={Boolean(busy)} restoring={restoring}
          hasOutput={hasOutput} onAction={jobAction} picker={picker} t={t} ui={ui} />}
        {stage === "run" && jobRef?.statusUrl.includes("/generation/asset-runs/") && job && !active &&
          <RunQualityPanel key={job.id} url={jobRef.statusUrl} onRepair={(run, planId) => {
            setRuns(items => [{ id: run.jobId, planId, statusUrl: run.statusUrl, state: "queued", createdAt: new Date().toISOString() },
              ...items.filter(item => item.id !== run.jobId)]);
            openRun({ projectId, statusUrl: run.statusUrl }, planId);
          }} />}
        {stage === "delivery" && <StudioDelivery projectId={jobRef?.projectId} job={job} slots={slots} previewId={previewId} select={setPreviewId}
          hasRun={Boolean(jobRef)} loading={restoring || Boolean(jobRef && !job)} picker={picker} t={t} ui={ui} />}
      </div>
    </main>
  );
}

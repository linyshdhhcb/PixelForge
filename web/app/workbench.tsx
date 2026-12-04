"use client";

import { useEffect, useRef, useState } from "react";
import type { PropBrief, PropSpec } from "../../src/contracts/static-prop";
import type { SpritePlan } from "../../src/contracts/sprite-plan";
import type { EffectStage, PlanIR, SlotOutput } from "../../src/contracts/asset-plan";
import { AssetPlanPanel, isRunnable } from "./asset-plan-panel";
import { AssetPreview } from "./asset-preview";
import { CharacterMotionPicker, type CharacterMotion } from "./character-motion-picker";
import { copy } from "./prop-copy";

type Locale = PropBrief["locale"];
type Prepared = { planId: string; plan: PlanIR; model: string; changes: { affected: string[]; removed: string[] } | null };
type LegacyResult = { fileId: string; spec: SpritePlan | PropSpec };
type Slot = { id: string; name: string; label: string; motion?: CharacterMotion; effectStage?: EffectStage | "sequence";
  artifact: SlotOutput | null; error: unknown };
type RunEvent = { seq: number; kind: keyof (typeof copy)["en"]["events"]; slotId: string | null };
type Job = {
  id: string;
  state: "queued" | "running" | "succeeded" | "failed" | "cancelled" | "needs_attention";
  stage: "prepare" | "process" | "publish" | "submit" | "download";
  result: LegacyResult | { planId: string } | null;
  cancelRequested: boolean;
  actions: { canCancel: boolean; canRetry: boolean; retryMayCharge?: boolean };
};
type JobRef = { projectId: string; statusUrl: string };
type ErrorCopy = "requestError" | "modelMissing" | "modelFailed" | "unsupported" | "budgetExceeded" | "changedPlan";
const storageKey = "pixelforge.current-prop";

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

async function api<T>(url: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, { ...init, cache: "no-store" });
  if (!response.ok) {
    const failure = await response.json().catch(() => null);
    throw new Error(failure?.code ?? `http_${response.status}`);
  }
  return response.json();
}

function post<T>(url: string, body: unknown, key?: string) {
  return api<T>(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...(key ? { "idempotency-key": key } : {}) },
    body: JSON.stringify(body),
  });
}

export function PropWorkbench() {
  const [locale, setLocale] = useState<Locale>("zh-CN");
  const [prompt, setPrompt] = useState("");
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [previousPlanId, setPreviousPlanId] = useState<string | undefined>();
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  const [jobRef, setJobRef] = useState<JobRef | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [busy, setBusy] = useState<"read" | "submit" | "job" | null>(null);
  const [error, setError] = useState<ErrorCopy | null>(null);
  const [offline, setOffline] = useState(false);
  const projectId = useRef<string | null>(null);
  const submission = useRef<{ selection: string; key: string } | null>(null);
  const promptInput = useRef<HTMLTextAreaElement>(null);
  const t = copy[locale];

  useEffect(() => {
    try {
      const stored = localStorage.getItem("pixelforge.language");
      setLocale(stored === "en" || stored === "zh-CN" ? stored : navigator.language.startsWith("zh") ? "zh-CN" : "en");
      const restored: JobRef | null = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
      if (restored && /^prj_[a-z0-9]+$/i.test(restored.projectId) &&
        new RegExp(`^/api/v1/projects/${restored.projectId}/(?:jobs|generation/asset-runs)/job_[a-z0-9]+$`, "i").test(restored.statusUrl)) {
        projectId.current = restored.projectId;
        setJobRef(restored);
      }
    } catch {
      // Storage may be unavailable in a private browsing session.
    }
  }, []);

  useEffect(() => { document.documentElement.lang = locale; }, [locale]);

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
        if (planId) setPreviousPlanId(previous => previous ?? planId);
        if (current.state === "queued" || current.state === "running") timer = setTimeout(poll, 500);
      } catch (failure) {
        if (controller.signal.aborted) return;
        if (failure instanceof Error && failure.message === "not_found") {
          projectId.current = null;
          setPreviousPlanId(undefined);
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

  function changeLanguage(next: Locale) {
    setLocale(next);
    try { localStorage.setItem("pixelforge.language", next); } catch {}
  }

  function changePrompt(value: string) {
    setPrompt(value);
    setPrepared(null);
    setError(null);
  }

  async function readBrief(revise: boolean) {
    if (busy || !prompt.trim()) return;
    setBusy("read");
    setError(null);
    try {
      if (!projectId.current) {
        const { project } = await post<{ project: { id: string } }>("/api/v1/projects", { name: "PixelForge" });
        projectId.current = project.id;
      }
      const next = await post<Prepared>(`/api/v1/projects/${projectId.current}/generation/asset-plans`,
        { prompt, locale, previousPlanId: revise ? previousPlanId : undefined });
      setPreviousPlanId(next.planId);
      setPrepared(next);
      setSelection(selectSlots(next.plan, new Set(), next.plan.slots.filter(slot =>
        isRunnable(slot) && slot.requirement === "required").map(slot => slot.id), true));
    } catch (failure) {
      const code = failure instanceof Error ? failure.message : "";
      setError(code === "capability_missing" || code === "provider_auth" ? "modelMissing"
        : code.startsWith("provider_") ? "modelFailed"
        : code === "validation_failed" ? "unsupported" : "requestError");
    }
    finally { setBusy(null); }
  }

  async function generate() {
    const id = projectId.current;
    if (!prepared || !id || busy || !selection.size) return;
    const { planId, plan } = prepared;
    const slotIds = plan.slots.filter(slot => selection.has(slot.id)).map(slot => slot.id);
    const selectionKey = [planId, ...slotIds].join(" ");
    if (submission.current?.selection !== selectionKey) submission.current = { selection: selectionKey, key: crypto.randomUUID() };
    setBusy("submit");
    setError(null);
    try {
      const { statusUrl } = await post<{ statusUrl: string }>(`/api/v1/projects/${id}/generation/asset-runs`,
        { planId, digest: plan.digest, slotIds }, submission.current.key);
      const reference = { projectId: id, statusUrl };
      try { sessionStorage.setItem(storageKey, JSON.stringify(reference)); } catch {}
      setJob(null);
      setSlots([]);
      setEvents([]);
      setPreviewId(null);
      setOffline(false);
      setJobRef(reference);
    } catch (failure) {
      const code = failure instanceof Error ? failure.message : "";
      setError(code === "budget_exceeded" ? "budgetExceeded" : code === "revision_conflict" ? "changedPlan" : "requestError");
    }
    finally { setBusy(null); }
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

  const generated = slots.flatMap(slot => slot.artifact
    ? [{ ...slot.artifact, slotId: slot.id, name: slot.name, motion: slot.motion, effectStage: slot.effectStage }] : []);
  const selectedArtifact = generated.find(artifact => artifact.fileId === previewId)
    ?? generated.find(artifact => artifact.effectStage === "sequence" || artifact.auxiliary?.some(file => file.key === "atlas")) ?? generated[0];
  const choices = generated.filter((artifact, index) => !artifact.motion ||
    generated.findIndex(item => item.motion?.assetKey === artifact.motion!.assetKey) === index);
  const legacy = job?.state === "succeeded" && job.result && "spec" in job.result ? job.result : null;
  const result = selectedArtifact ?? (legacy && { fileId: legacy.fileId, width: legacy.spec.size, height: legacy.spec.size,
    title: "title" in legacy.spec ? legacy.spec.title : t.templates[legacy.spec.template] });
  const project = jobRef ? `/api/v1/projects/${jobRef.projectId}` : "";
  const media = result ? `${project}/media/${result.fileId}` : undefined;
  const mapLayers = selectedArtifact?.auxiliary?.find(file => file.key === "layers");
  const effectCell = selectedArtifact?.effectStage ? selectedArtifact.preview?.frames[0]?.rect : undefined;
  const status = job
    ? job.cancelRequested && job.state === "running" ? t.cancelling
      : job.state === "running" ? (job.stage === "process" ? t.process : job.stage === "publish" ? t.publish : t.prepare)
      : t[job.state]
    : jobRef ? t.submitted : "";
  const active = jobRef && (!job || job.state === "queued" || job.state === "running");

  return (
    <>
      <header className="topbar">
        <div className="wordmark"><span className="mark" aria-hidden="true" />PixelForge</div>
        <div className="language" role="group" aria-label="Language">
          <button type="button" lang="zh-CN" aria-pressed={locale === "zh-CN"} onClick={() => changeLanguage("zh-CN")}>中文</button>
          <button type="button" lang="en" aria-label="English" aria-pressed={locale === "en"} onClick={() => changeLanguage("en")}>EN</button>
        </div>
      </header>
      <main className="sheet">
        <div className="intro"><h1>{t.headline}</h1><p>{t.lead}</p></div>
        <div className="workbench">
          <section className="controls" aria-label={t.prompt}>
            <form onSubmit={event => { event.preventDefault(); void readBrief(false); }}>
              <label htmlFor="prompt">{t.prompt}</label>
              <textarea ref={promptInput} id="prompt" rows={4} maxLength={1200} required
                value={prompt} disabled={Boolean(busy)} placeholder={t.placeholder} onChange={(event) => changePrompt(event.target.value)} />
              <div className="examples">
                <span>{t.examples}</span>
                {(["potion", "coin", "key", "chest"] as const).map((item, index) => (
                  <button type="button" key={item} disabled={Boolean(busy)} onClick={() => {
                    changePrompt(t.sample[index] ?? "");
                    promptInput.current?.focus();
                  }}>{t.templates[item]}</button>
                ))}
              </div>
              <button className={prepared ? "outline" : "primary"} disabled={Boolean(busy) || !prompt.trim()}>
                {busy === "read" ? t.reading : t.read}
              </button>
              {previousPlanId && <button type="button" className="outline" disabled={Boolean(busy) || !prompt.trim()}
                onClick={() => readBrief(true)}>{t.revise}</button>}
            </form>
            {prepared && (
              <AssetPlanPanel plan={prepared.plan} changes={prepared.changes} selected={selection} disabled={Boolean(busy || active)} t={t}
                submitting={busy === "submit"} onGenerate={generate}
                onSelect={(ids, checked) => setSelection(current => selectSlots(prepared.plan, current, ids, checked))} />
            )}
            {error && <p className="error" role="alert">{t[error]}</p>}
          </section>

          <section className="preview" aria-labelledby="preview-title">
            <div className="canvas-bar">
              <h2 id="preview-title">{t.preview}</h2>
              {result && <span className="metrics" title={effectCell ? `${t.atlas} ${result.width} × ${result.height} px` : undefined}>
                {effectCell?.[2] ?? result.width} × {effectCell?.[3] ?? result.height} px
              </span>}
            </div>
            <div className="canvas">
              {result && media
                ? <AssetPreview key={result.fileId} image={mapLayers ? { ...mapLayers, title: result.title } : result}
                  src={mapLayers ? `${project}/media/${mapLayers.fileId}` : media} preview={selectedArtifact?.preview} t={t} />
                : <div className="transparency"><span className="pixel-guide" aria-hidden="true" /></div>}
              {!result && !status && <p>{t.empty}</p>}
            </div>
            <div className="output">
              <div className="status-row" aria-live="polite">
                {status && <span className={active ? "status active" : "status"}>{status}</span>}
              </div>
              {offline && <p role="status">{t.reconnect}</p>}
              {job?.actions.canCancel && <button className="outline" disabled={Boolean(busy)} onClick={() => jobAction("cancel")}>{t.cancel}</button>}
              {job?.actions.canRetry && <button className="outline" disabled={Boolean(busy)} onClick={() => jobAction("retry")}>{t.retry}</button>}
              {choices.length > 1 && (
                <div className="downloads" role="group" aria-label={t.assets}>
                  {choices.map(artifact => <button key={artifact.slotId} type="button" className="outline artifact-choice"
                    aria-pressed={artifact.motion ? artifact.motion.assetKey === selectedArtifact?.motion?.assetKey : artifact.fileId === result?.fileId}
                    onClick={() => setPreviewId(artifact.fileId)}>{artifact.motion ? artifact.name : artifact.title}</button>)}
                </div>
              )}
              {selectedArtifact?.motion && <CharacterMotionPicker slots={slots} motion={selectedArtifact.motion} select={setPreviewId} t={t} />}
              {result && media && (
                <div className="downloads">
                  <a className="primary" href={media} download={`pixelforge-${selectedArtifact?.slotId.replaceAll(":", "-") ?? "prop"}.png`}>{t.png}</a>
                  {selectedArtifact?.metadataFileId && <a className="outline" href={`${project}/media/${selectedArtifact.metadataFileId}`}
                    download={`pixelforge-${selectedArtifact.slotId.replaceAll(":", "-")}.json`}>{t.metadata}</a>}
                  {selectedArtifact?.auxiliary?.map(file => <a key={file.fileId} className="outline" href={`${project}/media/${file.fileId}`}
                    download={`pixelforge-${selectedArtifact.slotId.replaceAll(":", "-")}-${file.key}.png`}>{file.key === "atlas" ? t.mapAtlas : t.mapLayers}</a>)}
                </div>
              )}
              {slots.filter(slot => slot.error).map(slot => {
                const details = (slot.error as { details?: { reason?: keyof typeof t.mapIssues; cells?: number[][] } })?.details;
                const issue = details?.reason && t.mapIssues[details.reason];
                return <p key={slot.id}>{t.slotFailed} · {slot.name} · {issue || slot.label}
                  {issue && details?.cells?.length ? ` · ${details.cells.slice(0, 5).map(cell => `(${cell.join(", ")})`).join(" ")}` : ""}</p>;
              })}
              {events.length > 0 && (
                <details>
                  <summary>{t.timeline}</summary>
                  <ol>{events.map(event => {
                    const slot = slots.find(item => item.id === event.slotId);
                    return <li key={event.seq}>{t.events[event.kind] ?? event.kind}{slot && ` · ${slot.name} · ${slot.label}`}</li>;
                  })}</ol>
                </details>
              )}
            </div>
          </section>
        </div>
      </main>
    </>
  );
}

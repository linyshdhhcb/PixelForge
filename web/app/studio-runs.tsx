import * as Select from "@radix-ui/react-select";
import { useId, useState, type ReactNode } from "react";
import type { AssetProfileId, EffectStage, SlotOutput } from "../../src/contracts/asset-plan";
import type { ExecutionTiming } from "../../src/contracts/execution-timing";
import type { PropSpec } from "../../src/contracts/static-prop";
import type { SpritePlan } from "../../src/contracts/sprite-plan";
import type { CharacterMotion } from "./character-motion-picker";
import type { copy } from "./prop-copy";
import type { StudioCopy } from "./studio-copy";
import { StudioIcon } from "./studio-shell";
import { AssetThumb, DetailPanel, profileIcons, type Inspection, type RunRef } from "./studio-detail";
import { RunQualityDetail } from "./run-quality-panel";

export type Slot = {
  id: string; name: string; label: string; assetKey?: string; profile?: AssetProfileId; direction?: string; action?: string; motion?: CharacterMotion; effectStage?: EffectStage | "sequence";
  artifact: SlotOutput | null; error: unknown;
};
export type RunEvent = { seq: number; kind: keyof (typeof copy)["en"]["events"]; slotId: string | null };
export type Job = {
  id: string;
  state: "queued" | "running" | "succeeded" | "failed" | "cancelled" | "needs_attention";
  stage: "prepare" | "process" | "publish" | "submit" | "download";
  result: { fileId: string; spec: SpritePlan | PropSpec } | { planId: string } | null;
  cancelRequested: boolean;
  execution?: ExecutionTiming;
  actions: { canCancel: boolean; canRetry: boolean; retryMayCharge?: boolean };
};
export type RunSummary = { id: string; state: Job["state"]; createdAt: string; planId: string | null; statusUrl: string };
type PropCopy = (typeof copy)[keyof typeof copy];

export function legacyArtifact(job: Job | null) {
  return job?.state === "succeeded" && job.result && "spec" in job.result ? job.result : null;
}

export function RunPicker({ runs, value, disabled, select, locale, t, ui }: {
  runs: RunSummary[]; value?: string; disabled: boolean; select: (url: string) => void;
  locale: string; t: PropCopy; ui: StudioCopy;
}) {
  const id = useId();
  if (runs.length < 2) return null;
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" });
  return (
    <div className="pf-studio-run-picker">
      <label id={`${id}-label`} htmlFor={id}>{ui.run}</label>
      <Select.Root value={value ?? ""} onValueChange={select} disabled={disabled}>
        <Select.Trigger id={id} aria-labelledby={`${id}-label`} className="pf-run-trigger">
          <Select.Value placeholder={ui.runPlaceholder} />
          <Select.Icon className="pf-run-chevron"><StudioIcon name="chevron-down" /></Select.Icon>
        </Select.Trigger>
        <Select.Portal>
          <Select.Content aria-labelledby={`${id}-label`} position="popper" align="start" sideOffset={6}
            collisionPadding={12} className="pf-run-menu">
            <Select.Viewport className="pf-run-menu-viewport">
              {runs.map(run => {
                const timestamp = date.format(new Date(run.createdAt));
                const status = run.state === "running" ? t.process : t[run.state];
                return (
                  <Select.Item key={run.id} value={run.statusUrl} textValue={`${timestamp} ${status}`} className="pf-run-option">
                    <Select.ItemText>
                      <span className="pf-run-record" data-run-state={run.state}>
                        <time dateTime={run.createdAt}>{timestamp}</time>
                        <span className="pf-run-record-status">{status}</span>
                      </span>
                    </Select.ItemText>
                    <Select.ItemIndicator className="pf-run-check"><StudioIcon name="check" /></Select.ItemIndicator>
                  </Select.Item>
                );
              })}
            </Select.Viewport>
          </Select.Content>
        </Select.Portal>
      </Select.Root>
    </div>
  );
}

export function slotState(slot: Slot, report?: Inspection["report"]) {
  if (slot.error || report?.findings.some(issue => issue.slotId === slot.id && issue.severity === "blocking")) return "failed";
  return slot.artifact ? "passed" : "pending";
}

export function StudioRunPanel({ projectId, job, slots, events, offline, active, busy, restoring, hasOutput, onAction, picker, currentRun, quality, refreshQuality, runUrl, onRepair, t, ui }: {
  projectId: string; job: Job | null; slots: Slot[]; events: RunEvent[]; offline: boolean; active: boolean; busy: boolean;
  restoring: boolean; hasOutput: boolean; onAction: (action: "cancel" | "retry") => void;
  picker: ReactNode; currentRun?: RunSummary; quality: Inspection; refreshQuality: () => void; runUrl?: string;
  onRepair: (run: RunRef, planId: string) => void; t: PropCopy; ui: StudioCopy;
}) {
  type Filter = "all" | "passed" | "failed";
  const [choice, setChoice] = useState<{ run?: string; filter: Filter; focus?: string }>({ filter: "all" });
  const runId = currentRun?.id;
  const filter = choice.run === runId ? choice.filter : "all";
  const focus = choice.run === runId ? choice.focus : undefined;
  const setFilter = (next: Filter) => setChoice({ run: runId, filter: next, focus });
  const setFocus = (next: string) => setChoice({ run: runId, filter, focus: next });
  const rows = [...slots];
  const seen = new Set(slots.map(slot => slot.id));
  for (const coverage of quality.report?.slots ?? []) {
    if (!seen.has(coverage.id) && slotState({ id: coverage.id, name: "", label: "", artifact: null, error: null }, quality.report) === "failed") {
      rows.push({ id: coverage.id, assetKey: coverage.assetKey, name: coverage.assetName ?? coverage.label,
        label: coverage.label, profile: coverage.profile as AssetProfileId, artifact: null, error: null });
    }
  }
  const groups = new Map<string, Slot[]>();
  for (const slot of rows) {
    const key = slot.assetKey ?? slot.name;
    groups.set(key, [...(groups.get(key) ?? []), slot]);
  }
  const passed = rows.filter(slot => slotState(slot, quality.report) === "passed").length || (legacyArtifact(job) ? 1 : 0);
  const failed = rows.filter(slot => slotState(slot, quality.report) === "failed").length;
  const unfinished = Math.max(rows.length - passed - failed, 0);
  const visible = [...groups.entries()].filter(([, group]) => filter === "all" || group.some(slot => slotState(slot, quality.report) === filter));
  const focusable = visible.flatMap(([, group]) => group).filter(slot => filter === "all" || slotState(slot, quality.report) === filter);
  const selected = focusable.find(slot => slot.id === focus)
    ?? focusable.find(slot => slotState(slot, quality.report) === "failed") ?? focusable[0];
  const group = selected ? groups.get(selected.assetKey ?? selected.name) ?? [] : [];
  const variantOptions = group.filter(slot => filter === "all" || slotState(slot, quality.report) === filter);
  const state = !job ? active ? t.submitted : "" : job.state !== "running" ? t[job.state]
    : job.cancelRequested ? t.cancelling : job.stage === "publish" ? t.publish : job.stage === "process" ? t.process : t.prepare;
  const status = state || (restoring ? ui.restoring : ui.noRuns);
  const media = `/api/v1/projects/${projectId}/media`;
  const artifact = selected?.artifact;
  const stageEvents = events.slice(-8);

  return <div className="pf-detail-grid" id="run-history">
    <DetailPanel title={ui.activity} icon="pipeline" id="run-records-title">
      {picker}
      <div className="pf-detail-run-current">
        <StudioIcon name={active ? "clock" : job?.state === "succeeded" ? "check" : "run"} />
        <div className="pf-detail-row-text"><strong role="status">{status}</strong>
          {currentRun && <time dateTime={currentRun.createdAt}>{new Intl.DateTimeFormat(ui.locale, { dateStyle: "short", timeStyle: "short" }).format(new Date(currentRun.createdAt))}</time>}
        </div>
      </div>
      {offline && <p role="status">{t.reconnect}</p>}
      {(job?.actions.canCancel || job?.actions.canRetry) && <div className="pf-detail-actions">
        {job.actions.canCancel && <button type="button" className="outline" disabled={busy} onClick={() => onAction("cancel")}>{t.cancel}</button>}
        {job.actions.canRetry && <button type="button" className={hasOutput ? "outline" : "primary"} disabled={busy} onClick={() => onAction("retry")}>{t.retry}</button>}
      </div>}
      {stageEvents.length > 0 && <div className="pf-detail-divider">
        <h3>{ui.timeline}</h3>
        <ol className="pf-detail-timeline">{stageEvents.map(event => {
          const slot = slots.find(item => item.id === event.slotId);
          return <li key={event.seq} data-alert={["slot.failed", "slot.qa_failed", "slot.needs_attention"].includes(event.kind)}>
            <span>{t.events[event.kind] ?? event.kind}</span>{slot && <small>{slot.name} · {slot.label}</small>}
          </li>;
        })}</ol>
      </div>}
    </DetailPanel>
    <DetailPanel title={ui.generationResults} icon="image" id="history-title">
      <div id="quality" className="pf-detail-counts">
        <dl className="pf-studio-counts">
          <div><dt>{ui.qualityPassed}</dt><dd data-state="passed">{passed}</dd></div>
          <div><dt>{ui.needsRepair}</dt><dd data-state={failed ? "failed" : undefined}>{failed}</dd></div>
          <div><dt>{active ? ui.qualityPending : ui.runNotStarted}</dt><dd>{!rows.length && active ? "…" : unfinished}</dd></div>
        </dl>
        {active && rows.length > 0 && <progress value={passed + failed} max={rows.length} aria-label={ui.steps[1]} />}
      </div>
      {rows.length > 0 && <div className="pf-detail-filters" role="group" aria-label={ui.generationResults}>
        {(["all", "passed", "failed"] as const).map(value => <button className="outline" key={value} type="button"
          aria-pressed={filter === value} onClick={() => setFilter(value)}>{value === "all" ? ui.all : value === "passed" ? ui.passed : ui.needsRepair}</button>)}
      </div>}
      {visible.length > 0 ? <ul className="pf-detail-list">{visible.map(([key, list]) => {
        const representative = list.find(slot => slotState(slot, quality.report) === (filter === "all" ? "failed" : filter)) ?? list[0]!;
        const thumb = list.find(slot => slot.artifact)?.artifact;
        const problems = list.some(slot => slotState(slot, quality.report) === "failed");
        const complete = list.filter(slot => slotState(slot, quality.report) === "passed").length;
        return <li key={key}><button type="button" className="pf-detail-row pf-detail-pick" aria-pressed={group === list}
          data-selected={group === list} onClick={() => setFocus(representative.id)}>
          <AssetThumb src={thumb ? `${media}/${thumb.fileId}` : undefined} art={thumb ?? undefined} icon={profileIcons[representative.profile ?? "other"]} />
          <span className="pf-detail-row-text"><strong>{representative.name}</strong><small>{representative.label}</small></span>
          <span className="pf-detail-row-status" data-tone={problems ? "warning" : complete === list.length ? "good" : "neutral"}>
            <strong>{complete} / {list.length}</strong><small>{problems ? ui.needsRepair : complete === list.length ? ui.passed : active ? ui.qualityPending : ui.runNotStarted}</small>
          </span>
        </button></li>;
      })}</ul> : <p className="pf-detail-muted">{rows.length ? ui.noMatchingAssets : hasOutput ? ui.viewResults : status}</p>}
    </DetailPanel>
    <DetailPanel title={ui.qualityDetails} icon="shield" id="quality-details-title">
      {selected ? <>
        <div className="pf-detail-item-title"><AssetThumb src={artifact ? `${media}/${artifact.fileId}` : undefined} art={artifact ?? undefined} icon={profileIcons[selected.profile ?? "other"]} />
          <div><h3>{selected.name}</h3><p>{selected.label}</p></div>
        </div>
        {variantOptions.length > 1 && <label className="preview-option">{ui.variantSelection}
          <select value={selected.id} onChange={event => setFocus(event.target.value)}>
            {variantOptions.map(slot => <option key={slot.id} value={slot.id}>{slot.label}</option>)}
          </select>
        </label>}
        {artifact && <div className="pf-quality-media"><img src={`${media}/${artifact.fileId}`} alt={artifact.title} width={artifact.width} height={artifact.height} /></div>}
        <RunQualityDetail key={selected.id} slot={selected} quality={quality} runUrl={runUrl} refresh={refreshQuality} onRepair={onRepair} active={active} t={t} ui={ui} />
      </> : <p className="pf-detail-muted">{ui.noQuality}</p>}
    </DetailPanel>
  </div>;
}

import * as Select from "@radix-ui/react-select";
import { useId, type ReactNode } from "react";
import type { EffectStage, SlotOutput } from "../../src/contracts/asset-plan";
import type { PropSpec } from "../../src/contracts/static-prop";
import type { SpritePlan } from "../../src/contracts/sprite-plan";
import type { CharacterMotion } from "./character-motion-picker";
import type { copy } from "./prop-copy";
import type { StudioCopy } from "./studio-copy";
import { StudioIcon, stageLink } from "./studio-shell";

export type Slot = {
  id: string; name: string; label: string; motion?: CharacterMotion; effectStage?: EffectStage | "sequence";
  artifact: SlotOutput | null; error: unknown;
};
export type RunEvent = { seq: number; kind: keyof (typeof copy)["en"]["events"]; slotId: string | null };
export type Job = {
  id: string;
  state: "queued" | "running" | "succeeded" | "failed" | "cancelled" | "needs_attention";
  stage: "prepare" | "process" | "publish" | "submit" | "download";
  result: { fileId: string; spec: SpritePlan | PropSpec } | { planId: string } | null;
  cancelRequested: boolean;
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

export function StudioRunPanel({ job, slots, events, offline, active, busy, restoring, hasOutput, onAction, picker, t, ui }: {
  job: Job | null; slots: Slot[]; events: RunEvent[]; offline: boolean; active: boolean; busy: boolean;
  restoring: boolean; hasOutput: boolean; onAction: (action: "cancel" | "retry") => void;
  picker: ReactNode; t: PropCopy; ui: StudioCopy;
}) {
  const passed = slots.filter(slot => slot.artifact).length || (legacyArtifact(job) ? 1 : 0);
  const failed = slots.filter(slot => slot.error).length;
  const status = !job ? active ? t.submitted : "" : job.state !== "running" ? t[job.state]
    : job.cancelRequested ? t.cancelling : job.stage === "publish" ? t.publish : job.stage === "process" ? t.process : t.prepare;
  const unfinished = slots.length - passed - failed;

  return (
    <section className="pf-studio-history pf-studio-panel" id="run-history" aria-labelledby="history-title">
      <div className="pf-stage-heading">
        <div><h2 id="history-title">{ui.steps[1]}</h2><p role="status">{status || (restoring ? ui.restoring : ui.noRuns)}</p></div>
        {picker}
      </div>
      {offline && <p role="status">{t.reconnect}</p>}
      {(job || active) ? <>
        <div id="quality" className="pf-quality-summary">
          <h3>{ui.quality}</h3>
          <dl className="pf-studio-counts">
            <div><dt>{ui.qualityPassed}</dt><dd data-state="passed">{passed}</dd></div>
            <div><dt>{ui.qualityFailed}</dt><dd data-state={failed ? "failed" : undefined}>{failed}</dd></div>
            <div><dt>{active ? ui.qualityPending : ui.runNotStarted}</dt><dd>{!slots.length && active ? "…" : Math.max(unfinished, 0)}</dd></div>
          </dl>
          {active && slots.length > 0 && <progress value={passed + failed} max={slots.length} aria-label={ui.steps[1]} />}
        </div>
        <div className="pf-stage-actions">
          {job?.actions.canCancel && <button type="button" className="outline" disabled={busy} onClick={() => onAction("cancel")}>{t.cancel}</button>}
          {job?.actions.canRetry && <button type="button" className={hasOutput ? "outline" : "primary"} disabled={busy} onClick={() => onAction("retry")}>{t.retry}</button>}
          {hasOutput && <a className="primary" href="#results" onClick={event => stageLink(event, "delivery")}><StudioIcon name="grid" />{ui.viewResults}</a>}
          {!active && !hasOutput && !job?.actions.canRetry && <a className="outline" href="#plan"
            onClick={event => stageLink(event, "review")}>{ui.viewPlan}</a>}
        </div>
        {slots.length > 0 && <ul className="pf-run-slots">
          {slots.map(slot => {
            const details = (slot.error as { details?: { reason?: keyof typeof t.mapIssues; cells?: number[][] } })?.details;
            const issue = details?.reason && t.mapIssues[details.reason];
            const state = slot.artifact ? "passed" : slot.error ? "failed" : "pending";
            return <li key={slot.id} data-state={state}>
              <div><strong>{slot.name}</strong><small>{slot.label}</small>
                {issue && <small>{issue}{details?.cells?.length ? ` · ${details.cells.slice(0, 5).map(cell => `(${cell.join(", ")})`).join(" ")}` : ""}</small>}
              </div>
              <span>{slot.artifact ? ui.qualityPassed : slot.error ? ui.qualityFailed : active ? ui.qualityPending : ui.runNotStarted}</span>
            </li>;
          })}
        </ul>}
        {events.length > 0 && <details>
          <summary>{t.timeline}</summary>
          <ol className="pf-studio-events">{events.map(event => {
            const slot = slots.find(item => item.id === event.slotId);
            return <li key={event.seq}>{t.events[event.kind] ?? event.kind}{slot && ` · ${slot.name} · ${slot.label}`}</li>;
          })}</ol>
        </details>}
      </> : !restoring && <div id="quality">
        <a className="primary" href="#plan" onClick={event => stageLink(event, "review")}>{ui.viewPlan}</a>
      </div>}
    </section>
  );
}

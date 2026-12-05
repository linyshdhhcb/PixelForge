import type { MouseEvent } from "react";
import type { StudioCopy } from "./studio-copy";
import { WorkspaceIcon } from "./workspace-icon";

export function StudioIcon({ name }: { name: string }) {
  return <WorkspaceIcon name={name} className="pf-studio-icon" />;
}

const steps = [
  ["review", "clipboard", "#plan"],
  ["run", "pipeline", "#run-history"], ["delivery", "download", "#results"],
] as const;
export type StudioStage = typeof steps[number][0];

export function stageFromHash(hash: string): StudioStage | undefined {
  if (hash === "#quality") return "run";
  if (hash === "#download") return "delivery";
  if (hash === "#spec-title") return "review";
  return steps.find(([, , anchor]) => anchor === hash)?.[0];
}

export function goToStage(stage: StudioStage) {
  window.location.hash = steps.find(([key]) => key === stage)![2];
}

export function stageLink(event: MouseEvent<HTMLAnchorElement>, stage: StudioStage) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  goToStage(stage);
}

export function StudioSteps({ t, current, reachable, completed }: {
  t: StudioCopy; current: StudioStage; reachable: number; completed: number;
}) {
  return (
    <nav className="pf-studio-steps" aria-label={t.stepsLabel}>
      <ol>
        {steps.map(([key, icon, anchor], index) => {
          const label = t.steps[index];
          const selected = current === key;
          const content = <><StudioIcon name={index < completed && !selected ? "check-round" : icon} /><span className="pf-step-long">{label}</span><span className="pf-step-short">{t.shortSteps[index]}</span></>;
          return <li key={key} data-complete={index < completed ? "" : undefined}>
            {index <= reachable || selected
              ? <a href={anchor} onClick={event => stageLink(event, key)} aria-label={label} aria-current={selected ? "step" : undefined}>{content}</a>
              : <span aria-disabled="true">{content}</span>}
          </li>;
        })}
      </ol>
    </nav>
  );
}

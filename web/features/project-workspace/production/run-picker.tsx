import * as Select from "@radix-ui/react-select";
import { useId } from "react";
import type { StudioCopy } from "../../../shared/copy/studio-copy";
import { StudioIcon } from "../../../shared/ui/studio-icon";
import type { PropCopy, RunSummary } from "./run-types";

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

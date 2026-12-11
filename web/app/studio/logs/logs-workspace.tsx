"use client";

import * as Select from "@radix-ui/react-select";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import type { Diagnostics, ObservationPage } from "../../../../src/contracts/observability";
import { requestApi } from "../../../shared/api-client";
import { StudioIcon } from "../../../shared/ui/studio-icon";
import { useWorkspace } from "../../../shared/layout/app-shell";
import { copy, eventTitle, type LogCopy, type LogLocale } from "./logs-copy";

const filters = ["level", "source", "traceId", "jobId", "requestId"] as const;

export function LogsWorkspace() {
  const params = useSearchParams();
  const { locale, localTools } = useWorkspace();
  const t = copy[locale];
  const project = params.get("project") ?? "";
  const query = new URLSearchParams();
  for (const key of [...filters, "before"]) {
    const value = params.get(key);
    if (value) query.set(key, value);
  }
  return <main className="pf-logs">
    <header className="pf-logs-header">
      <div>
        <Link href={project ? "/studio?" + new URLSearchParams({ project }) : "/studio"}>
          <StudioIcon name="folder" />{project ? t.back : t.projects}
        </Link>
        <h1>{project ? t.project : t.diagnostics}</h1>
      </div>
      {project && localTools && <Link className="pf-logs-button" href="/studio/logs"><StudioIcon name="pipeline" />{t.diagnostics}</Link>}
    </header>
    {localTools ? <LogPage key={project + "|" + query} project={project} query={query} locale={locale} t={t} />
      : <p className="pf-logs-notice">{t.unavailable}</p>}
  </main>;
}

function FilterSelect({ label, name, options, value, all }: {
  label: string; name: string; options: Record<string, string>; value: string; all: string;
}) {
  const id = "pf-log-" + name;
  return <div className="pf-log-field">
    <label id={id} htmlFor={id + "-trigger"}>{label}</label>
    <Select.Root name={name} defaultValue={Object.hasOwn(options, value) ? value : "all"}>
      <Select.Trigger className="pf-logs-input" aria-labelledby={id} id={id + "-trigger"}>
        <Select.Value /><Select.Icon asChild><StudioIcon name="chevron-down" /></Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content className="pf-run-menu pf-logs-select-menu" position="popper" sideOffset={5}>
          <Select.Viewport className="pf-run-menu-viewport">
            {Object.entries({ all, ...options }).map(([id, text]) => <Select.Item key={id} value={id} className="pf-run-option">
              <Select.ItemText>{text}</Select.ItemText>
              <Select.ItemIndicator className="pf-run-check"><StudioIcon name="check" /></Select.ItemIndicator>
            </Select.Item>)}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  </div>;
}

class LogHttpError extends Error {
  constructor(readonly status: number) { super(String(status)); }
}

async function read<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await requestApi(url, { signal });
  if (!response.ok) throw new LogHttpError(response.status);
  return response.json() as Promise<T>;
}

function LogPage({ project, query, locale, t }: { project: string; query: URLSearchParams; locale: LogLocale; t: LogCopy }) {
  const router = useRouter();
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<{ page?: ObservationPage; blocked?: boolean; refresh: number }>();
  const [snapshot, setSnapshot] = useState<Diagnostics>();
  const request = new URLSearchParams(query);
  request.set("limit", "25");
  const endpoint = project ? "/api/v1/projects/" + encodeURIComponent(project) + "/logs" : "/api/v1/diagnostics/logs";
  const url = endpoint + "?" + request;

  useEffect(() => {
    const controller = new AbortController();
    void read<ObservationPage>(url, controller.signal)
      .then(page => { if (!controller.signal.aborted) setResult({ page, refresh }); })
      .catch(error => {
        if (!controller.signal.aborted) setResult({ blocked: error instanceof LogHttpError && error.status === 403, refresh });
      });
    if (!project) {
      void read<Diagnostics>("/api/v1/diagnostics", controller.signal)
        .then(data => { if (!controller.signal.aborted) setSnapshot(data); })
        .catch(() => { if (!controller.signal.aborted) setSnapshot(undefined); });
    }
    return () => controller.abort();
  }, [project, refresh, url]);

  function href(next: URLSearchParams) {
    if (project) next.set("project", project);
    return "/studio/logs?" + next;
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const next = new URLSearchParams();
    for (const key of filters) {
      const value = String(data.get(key) ?? "").trim();
      if (value && value !== "all") next.set(key, value);
    }
    router.push(href(next));
  }

  const loading = result?.refresh !== refresh;
  const page = result?.page;
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "medium" });
  const number = new Intl.NumberFormat(locale);
  const latest = new URLSearchParams(query);
  latest.delete("before");
  const next = new URLSearchParams(query);
  if (page?.nextBefore) next.set("before", String(page.nextBefore));

  return <>
    {!project && snapshot && <RuntimeSummary data={snapshot} t={t} number={number} />}
    <form aria-label={t.filters} className="pf-logs-filters" onSubmit={submit}>
      <FilterSelect label={t.level} name="level" options={t.levels} value={query.get("level") ?? ""} all={t.all} />
      <FilterSelect label={t.source} name="source" options={t.sources} value={query.get("source") ?? ""} all={t.all} />
      <label className="pf-log-field">{t.traceId}<input name="traceId" className="pf-logs-input" autoComplete="off" spellCheck={false}
        maxLength={32} pattern="[a-f0-9]{32}" defaultValue={query.get("traceId") ?? ""} /></label>
      <label className="pf-log-field">{t.jobId}<input name="jobId" className="pf-logs-input" autoComplete="off" spellCheck={false}
        maxLength={96} pattern="job_[a-zA-Z0-9]+" defaultValue={query.get("jobId") ?? ""} /></label>
      <label className="pf-log-field">{t.requestId}<input name="requestId" className="pf-logs-input" autoComplete="off" spellCheck={false}
        maxLength={32} pattern="[a-f0-9]{32}" defaultValue={query.get("requestId") ?? ""} /></label>
      <div className="pf-logs-actions">
        <button className="pf-logs-button pf-logs-apply" type="submit">{t.apply}</button>
        <button className="pf-logs-button" type="button" disabled={loading} onClick={() => setRefresh(value => value + 1)}>{t.refresh}</button>
        {filters.some(key => query.has(key)) && <Link href={href(new URLSearchParams())}>{t.clear}</Link>}
      </div>
    </form>
    {loading ? <p className="pf-logs-notice" role="status">{t.loading}</p> : !page
      ? <p className="pf-logs-notice" role="alert">{result?.blocked ? t.unavailable : t.failure}</p> : page.entries.length === 0
      ? <p className="pf-logs-notice" role="status">{t.empty}</p> : null}
    {page && page.entries.length > 0 && <ol aria-busy={loading} className="pf-log-entries">
      {page.entries.map(event => <li key={event.id}>
        <details>
          <summary>
            <time dateTime={event.occurredAt}>{date.format(new Date(event.occurredAt))}</time>
            <span className="pf-log-badge" data-level={event.level}>{t.levels[event.level]}</span>
            <span className="pf-log-event">{eventTitle(event.name, locale)}</span>
            <span className="pf-log-source">{t.sources[event.source]}</span>
            <span className="pf-log-duration">{event.durationMs === undefined ? "—" : number.format(event.durationMs) + " ms"}</span>
            <StudioIcon name="chevron-down" />
          </summary>
          <dl className="pf-log-event-details" aria-label={t.details} translate="no">
            {Object.entries({ event: event.name, traceId: event.traceId, requestId: event.requestId, projectId: event.projectId,
              planId: event.planId, jobId: event.jobId, attemptId: event.attemptId, workerId: event.workerId, slotId: event.slotId,
              ...event.attributes }).filter(([, value]) => value !== undefined)
              .map(([key, value]) => <div key={key}><dt>{key}</dt><dd>
                {key === "traceId" || key === "jobId" || key === "requestId" ? <Link href={href(new URLSearchParams({ [key]: String(value) }))}>{String(value)}</Link>
                  : String(value)}
              </dd></div>)}
          </dl>
        </details>
      </li>)}
    </ol>}
    {(query.has("before") || page?.nextBefore != null) && <div className="pf-logs-actions">
      {query.has("before") && <Link className="pf-logs-button" href={href(latest)}>{t.newer}</Link>}
      {page?.nextBefore != null && <Link className="pf-logs-button" href={href(next)}>{t.older}</Link>}
    </div>}
  </>;
}

function RuntimeSummary({ data, t, number }: { data: Diagnostics; t: LogCopy; number: Intl.NumberFormat }) {
  const duration = (ms: number | null) => ms === null ? t.none : number.format(ms) + " ms";
  return <section className="pf-logs-runtime" aria-label={t.diagnostics}>
    <dl>
      <div><dt>{t.worker}</dt><dd>{number.format(data.worker.active)}</dd></div>
      <div><dt>{t.queue}</dt><dd>{number.format(data.queue.queued)}</dd></div>
      <div><dt>{t.running}</dt><dd>{number.format(data.queue.running)}</dd></div>
      <div><dt>{t.errors}</dt><dd>{number.format(data.recent.errors)}</dd></div>
      <div><dt>{t.p95}</dt><dd>{duration(data.recent.jobs.p95Ms)}</dd></div>
      <div><dt>{t.apiP95}</dt><dd>{duration(data.recent.api.p95Ms)}</dd></div>
      <div><dt>{t.modelP95}</dt><dd>{duration(data.recent.model.p95Ms)}</dd></div>
    </dl>
    {data.signals.length > 0 && <ul>{data.signals.map(signal => <li key={signal}>{t.signals[signal]}</li>)}</ul>}
  </section>;
}

"use client";

import Link from "next/link";
import { useSelectedLayoutSegment, useSearchParams } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { projectLink, projectSections, type ProjectSection } from "../project-workspace-links";
import { api } from "../workspace-api";
import { WorkspaceIcon as Icon } from "../workspace-icon";
import { useWorkspace } from "../workspace-shell";
import type { WorkspaceSummary } from "./types";

export const media = (projectId: string, fileId: string) =>
  `/api/v1/projects/${encodeURIComponent(projectId)}/media/${encodeURIComponent(fileId)}`;

const Scope = createContext<{
  projectId: string;
  base: string;
  summary: WorkspaceSummary | null;
  lastSummary: WorkspaceSummary | null;
  offline: boolean;
  refresh: () => void;
} | null>(null);

export function useProjectWorkspace() {
  const value = useContext(Scope);
  if (!value) throw new Error("Project workspace layout is missing");
  const { locale, localTools } = useWorkspace();
  const t = (zh: string, en: string) => locale === "zh-CN" ? zh : en;
  const date = (value: string) => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
  return { ...value, locale, localTools, t, date };
}

export function ProjectWorkspace({ projectId, children }: { projectId: string; children: ReactNode }) {
  const section = useSelectedLayoutSegment();
  const search = useSearchParams();
  const batch = search.get("batchId");
  const run = search.get("runId");
  const plan = search.get("planId");
  const scopeKey = [batch, run, plan].join("/");
  const [record, setRecord] = useState<{ key: string; data: WorkspaceSummary } | null>(null);
  const summary = record?.key === scopeKey ? record.data : null;
  const [problem, setProblem] = useState("");
  const [locationSlot, setLocationSlot] = useState<HTMLElement | null>(null);
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion(value => value + 1), []);
  const { locale } = useWorkspace();
  const zh = locale === "zh-CN";
  const base = `/api/v1/projects/${encodeURIComponent(projectId)}`;
  useEffect(() => {
    setLocationSlot(document.getElementById("workspace-project-location"));
  }, []);

  useEffect(() => {
    const stop = new AbortController();
    let poll: ReturnType<typeof setTimeout>;
    const query = new URLSearchParams();
    if (batch) query.set("batchId", batch);
    if (run) query.set("runId", run);
    if (plan) query.set("planId", plan);
    async function read() {
      try {
        const result = await api<WorkspaceSummary>(`${base}/generation/workspace-summary?${query}`, { signal: stop.signal });
        if (stop.signal.aborted) return;
        setRecord({ key: scopeKey, data: result });
        setProblem("");
        if (result.running || section === "review") poll = setTimeout(read, 2200);
      } catch (error) {
        if (stop.signal.aborted) return;
        setProblem((error as Error).message);
        poll = setTimeout(read, 5000);
      }
    }
    void read();
    return () => { stop.abort(); clearTimeout(poll); };
  }, [base, batch, run, plan, scopeKey, section, version]);

  const loaded = Boolean(summary);
  useEffect(() => {
    if (!loaded || window.location.hash !== "#quality") return;
    const frame = requestAnimationFrame(() => document.getElementById("quality")?.scrollIntoView());
    return () => cancelAnimationFrame(frame);
  }, [loaded, section, scopeKey]);

  function href(page: ProjectSection) {
    const query = new URLSearchParams();
    if (batch) query.set("batchId", batch);
    if (run && page !== "scope" && page !== "style") query.set("runId", run);
    if (plan && (page === "scope" || page === "style")) query.set("planId", plan);
    return projectLink(projectId, page, query);
  }

  return <Scope.Provider value={{ projectId, base, summary, lastSummary: record?.data ?? null, offline: Boolean(problem), refresh }}>
    <main className="pf-studio pf-project-workspace" data-section={section}>
      <a className="pf-detail-skip" href="#project-content">{zh ? "跳到项目内容" : "Skip to project content"}</a>
      {locationSlot && createPortal(<nav className="pw-crumb" aria-label={zh ? "当前位置" : "Breadcrumb"}>
        <Link href="/studio"><Icon name="folder" />{zh ? "项目" : "Projects"}</Link>
        <Icon name="chevron-right" /><span>{record?.data.project.name ?? (zh ? "项目工作区" : "Project workspace")}</span>
      </nav>, locationSlot)}
      <nav className="pw-tabs" aria-label={zh ? "项目导航" : "Project navigation"}>
        {projectSections.map(([page, chinese, english, icon]) => <Link key={page} href={href(page)}
          aria-current={page === section ? "page" : undefined}><Icon name={icon} />{zh ? chinese : english}</Link>)}
      </nav>
      <div id="project-content" tabIndex={-1} className="pw-content">
        {problem && <p className="pw-notice" role="alert">{problem === "not_found" || problem === "http_404"
          ? (zh ? "找不到该项目或深链接记录。" : "This project or linked record could not be found.")
          : (zh ? "读取失败，正在尝试恢复连接。" : "Connection lost. Retrying…")}
          <button type="button" className="outline" onClick={() => setVersion(value => value + 1)}>{zh ? "重新读取" : "Reload"}</button>
        </p>}
        {children}
      </div>
    </main>
  </Scope.Provider>;
}

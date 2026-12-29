"use client";
import { translator, uiText } from "../../shared/i18n/locale";

import { IntentLink as Link } from "../../shared/ui/intent-link";
import { useRouter, useSelectedLayoutSegment, useSearchParams } from "next/navigation";
import { Fragment, createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { projectLink, projectSections, type ProjectSection } from "../projects/project-workspace-links";
import { useProjectPlanning } from "../projects/project-planning";
import { api } from "../../shared/api-client";
import { WorkspaceIcon as Icon } from "../../shared/ui/workspace-icon";
import { useWorkspace } from "../../shared/layout/app-shell";
import { studioEnabled } from "./agent/canvas/policy";
import { WorkflowTools } from "./workflow-tools";
import type { WorkspaceSummary } from "./types";

export const media = (projectId: string, fileId: string) =>
  `/api/v1/projects/${encodeURIComponent(projectId)}/media/${encodeURIComponent(fileId)}`;

const Scope = createContext<{
  projectId: string;
  base: string;
  summary: WorkspaceSummary | null;
  lastSummary: WorkspaceSummary | null;
  studioDrafts: Map<string,string>;
  primeBatch: (snapshot: WorkspaceSummary) => void;
  offline: boolean;
  creation: boolean;
  refresh: () => void;
} | null>(null);

export function useProjectWorkspace() {
  const value = useContext(Scope);
  if (!value) throw new Error("Project workspace layout is missing");
  const { locale, localTools, dark, toggleTheme } = useWorkspace();
  const t = translator(locale);
  const date = (value: string) => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
  return { ...value, locale, localTools, dark, toggleTheme, t, date };
}

export function ProjectWorkspace({ projectId, children }: { projectId: string; children: ReactNode }) {
  const router = useRouter();
  const section = useSelectedLayoutSegment();
  const search = useSearchParams();
  const batch = search.get("batchId");
  const run = search.get("runId");
  const plan = search.get("planId");
  const agentView = section === "agent";
  const scopeKey = [batch, run, plan, agentView || (section === "production" && search.get("view") === "canvas") ? "agent" : "workflow"].join("/");
  const [record, setRecord] = useState<{ key: string; data: WorkspaceSummary } | null>(null);
  // Selecting a cached output only changes the search params. Show its
  // snapshot until the new batch stream supplies the authoritative state.
  const [primed, primeBatch] = useState<WorkspaceSummary | null>(null);
  const summary = record?.key === scopeKey ? record.data :
    batch && !run && !plan && scopeKey.endsWith("/agent") && primed?.project.id === projectId &&
    primed.batch?.id === batch ? primed : null;
  const planning = useProjectPlanning(projectId);
  const inventoryCanvas = section === "scope" && search.get("view") === "inventory";
  const productionCanvas = section === "production" && search.get("view") === "canvas";
  const planningCanvas = section === "scope" && !search.has("details") && (
    search.has("creationId") || search.get("view") === "canvas" ||
    (!plan && !batch && !run && !summary?.wholeProject && !summary?.projectInventory?.expected && (Boolean(planning) || Boolean(summary?.latest && !summary.batch))));
  const [studioDrafts] = useState(() => new Map<string,string>());
  const inStudio = (agentView || productionCanvas || (inventoryCanvas && !search.has("creationId"))) && studioEnabled(search);
  const creation = planningCanvas || inventoryCanvas || agentView || productionCanvas;
  useEffect(()=>{
    if(summary)try{sessionStorage.setItem("pf:last-project",projectId)}catch{}
    if(!creation||!section||(!summary&&!planning))return;
    try{sessionStorage.setItem("pf:resume:"+projectId,location.pathname+location.search)}catch{}
  },[creation,section,search,projectId,!!summary,!!planning]);
  const [problem, setProblem] = useState("");
  const [locationSlot, setLocationSlot] = useState<HTMLElement | null>(null);
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion(value => value + 1), []);
  const { locale } = useWorkspace();
  const base = `/api/v1/projects/${encodeURIComponent(projectId)}`;
  useEffect(() => {
    setLocationSlot(document.getElementById("workspace-project-location"));
  }, []);

  useEffect(() => {
    const query = new URLSearchParams();
    if (!agentView && !productionCanvas && !inventoryCanvas && !batch && !run && !plan) query.set("history", "1");
    if (batch) query.set("batchId", batch);
    if (run) query.set("runId", run);
    if (plan) query.set("planId", plan);
    const stop = new AbortController();
    let poll: ReturnType<typeof setTimeout>;
    if (agentView || productionCanvas) {
      const stream = new EventSource(`${base}/generation/workspace-activity?${query}`);
      let received = false;
      let reconnect: ReturnType<typeof setTimeout> | undefined;
      stream.onmessage = event => {
        if (stream.readyState === EventSource.CLOSED) return;
        received = true;
        clearTimeout(reconnect);
        reconnect = undefined;
        const result = JSON.parse(event.data) as WorkspaceSummary;
        setRecord(previous => {
          const sameRun = previous?.key === scopeKey && previous.data.batch?.id === result.batch?.id &&
            previous.data.plan?.planId === result.plan?.planId;
          if (!sameRun) return { key: scopeKey, data: result };
          const events = new Map(previous.data.events.map(item => [item.seq, item]));
          for (const item of result.events) events.set(item.seq, item);
          return { key: scopeKey, data: { ...result, events: [...events.values()].sort((a, b) => b.seq - a.seq).slice(0, 100) } };
        });
        setProblem("");
      };
      stream.onerror = () => {
        // Fall back to read-only snapshots when the stream cannot recover.
        reconnect ??= setTimeout(() => {
          stream.close();
          void read();
        }, received ? 3500 : 800);
      };
      return () => { stop.abort(); clearTimeout(poll); clearTimeout(reconnect); stream.close(); };
    }

    async function read() {
      try {
        const result = await api<WorkspaceSummary>(`${base}/generation/workspace-summary?${query}`, { signal: stop.signal });
        if (stop.signal.aborted) return;
        setRecord({ key: scopeKey, data: result });
        setProblem("");
        const inventory = result.projectInventory;
        const tracksProject = (section === "overview" || section === "production" || inventoryCanvas) && inventory?.autoRun &&
          inventory.generated + inventory.blocked < inventory.expected;
        if (agentView || productionCanvas || result.running || tracksProject || ["queued", "running"].includes(result.creation?.state ?? "")) poll = setTimeout(read, 2200);
        else if (section === "review") poll = setTimeout(read, 15_000);
      } catch (error) {
        if (stop.signal.aborted) return;
        const code = (error as Error).message;
        setProblem(code);
        if (["forbidden","http_403","not_found","http_404"].includes(code)) {
          setRecord(null);
          primeBatch(null);
          return;
        }
        poll = setTimeout(read, 5000);
      }
    }
    void read();
    return () => { stop.abort(); clearTimeout(poll); };
  }, [base, batch, run, plan, scopeKey, section, agentView, inventoryCanvas, productionCanvas, version]);

  const loaded = Boolean(summary);
  useEffect(() => {
    if (!loaded || window.location.hash !== "#quality") return;
    const frame = requestAnimationFrame(() => document.getElementById("quality")?.scrollIntoView());
    return () => cancelAnimationFrame(frame);
  }, [loaded, section, scopeKey]);

  function href(page: ProjectSection | "agent") {
    const query = new URLSearchParams();
    if (page === "scope" && !batch && !plan && (creation || planning || (summary?.latest && !summary.batch && !summary.projectInventory?.expected))) {
      query.set("details", "1");
    }
    const fromWorkbench = creation && !summary?.wholeProject && page !== "agent" && !run && !plan && (summary?.batches.length ?? 0) > 1;
    if (batch && !fromWorkbench) query.set("batchId", batch);
    if (run && page !== "scope" && page !== "style") query.set("runId", run);
    if (plan && (page === "scope" || page === "style" || page === "agent")) query.set("planId", plan);
    // Carry the selection between tools without narrowing the project summary.
    for (const key of ["slotId", "assetId"]) {
      const value = search.get(key);
      if (value && (!fromWorkbench || key === "assetId")) query.set(key, value);
      if (fromWorkbench && key === "slotId" && value && summary?.batch) {
        query.set(key, summary.batch.id + "/" + value);
      }
    }
    if (page === "agent" && !agentView) {
      const selected = summary?.history && summary.variants.find(item => item.id === search.get("slotId") ||
        item.artifact?.assetId === search.get("assetId"));
      if (selected && selected.batchId) {
        query.set("batchId", selected.batchId);
        query.set("slotId", selected.id.slice(selected.batchId.length + 1));
      }
      if (section) query.set("workflow", section);
      if (!batch && !run && !plan && !summary?.wholeProject) {
        if (summary?.batch) query.set("batchId", summary.batch.id);
        else if (summary?.jobs[0]) query.set("runId", summary.jobs[0].id);
      }
    }
    return projectLink(projectId, page, query);
  }

  const pendingCreation = summary?.creation && ["queued", "running"].includes(summary.creation.state) && !batch && !run && !plan;
  const workbenchHref = pendingCreation
    ? projectLink(projectId, "agent", new URLSearchParams({ creationId: summary.creation!.id }))
    : href("agent");
  const switcher = <nav className="pw-view-switch" aria-label={uiText(locale, "项目视图", "Project view")}>
    {creation ? <WorkflowTools href={href} previous={search.get("workflow")} />
      : <Link href={workbenchHref} className="pw-tool-trigger" aria-label={uiText(locale, "Agent 工作台", "Agent Workbench")}
          onNavigate={() => window.scrollTo({ top: 0, behavior: "instant" })}>
        <Icon name="sparkles" /><span>{uiText(locale, "Agent 工作台", "Agent Workbench")}</span><span className="pw-short">Agent</span>
      </Link>}
  </nav>;
  return <Scope.Provider value={{ projectId, base, summary, studioDrafts, primeBatch, lastSummary: record?.data ?? null, offline: Boolean(problem), refresh, creation }}>
    <main className="pf-studio pf-project-workspace" data-studio={inStudio || undefined} data-section={section} data-creation={creation || undefined}>
      <a className="pf-detail-skip" href="#project-content">{uiText(locale, "跳到项目内容", "Skip to project content")}</a>
      {locationSlot && createPortal(<div className="pw-location-bar"><nav className="pw-crumb" aria-label={uiText(locale, "当前位置", "Breadcrumb")}>
        <Link href="/studio" aria-label={uiText(locale, "项目", "Projects")}><Icon name="folder" />{uiText(locale, "项目", "Projects")}</Link>
        <Icon name="chevron-right" /><span title={record?.data.project.name}>{record?.data.project.name ?? (uiText(locale, "项目工作区", "Project workspace"))}</span>
      </nav>{switcher}</div>, locationSlot)}
      {!creation && <nav className="pw-tabs" lang={locale} aria-label={uiText(locale, "项目导航", "Project navigation")}>
        {projectSections.map(([page, chinese, english, icon]) => <Link key={page} data-tool={page} href={href(page)}
          onNavigate={() => window.scrollTo({ top: 0, behavior: "instant" })}
          aria-current={page === section ? "page" : undefined}><Icon name={icon} />{uiText(locale, chinese, english)}</Link>)}
      </nav>}
      <div id="project-content" tabIndex={-1} className="pw-content">
        {!creation && section !== "production" && summary && summary.batches.length > 1 && <div className="pw-actions pw-pipeline-controls">
          <label className="pw-field">{uiText(locale, "查看范围", "View scope")}
            <select name="workspace-batch" value={batch ?? summary.batch?.id ?? ""} onChange={event => {
              const id = event.target.value;
              const params = new URLSearchParams();
              if (id) params.set("batchId", id);
              router.push(projectLink(projectId, section as ProjectSection, params));
            }}>
              <option value="">{uiText(locale, "整个项目", "Entire project")}</option>
              {summary.batches.map((item, index) => <option key={item.id} value={item.id}>
                {uiText(locale, "批次", "Batch")} {summary.batches.length - index} · {new Date(item.createdAt).toLocaleString(locale)} · {item.count} {uiText(locale, "项", "items")}
              </option>)}
            </select>
          </label>
        </div>}
        {summary?.creation && !search.has("creationId") &&
          <Link className="pw-notice" href={projectLink(projectId, "scope", new URLSearchParams({ creationId: summary.creation.id }))}>
            <Icon name="sparkles" />{["queued", "running"].includes(summary.creation.state)
              ? (uiText(locale, "Agent 正在规划，查看进度", "Agent is planning · View progress"))
              : (uiText(locale, "上次规划未完成，查看原因并重试", "Planning stopped · Inspect and retry"))}
          </Link>}
        {problem && <p className="pw-notice" role="alert">{problem === "not_found" || problem === "http_404"
          ? (uiText(locale, "找不到该项目或深链接记录。", "This project or linked record could not be found."))
          : problem === "forbidden" || problem === "http_403"
            ? (uiText(locale, "无权读取此任务，请检查项目权限。", "Access denied. Check project permissions."))
            : (uiText(locale, "读取失败，正在尝试恢复连接。", "Connection lost. Retrying…"))}
          <button type="button" className="outline" onClick={() => setVersion(value => value + 1)}>{uiText(locale, "重新读取", "Reload")}</button>
        </p>}
        <Fragment key={section === "delivery" ? scopeKey : section}>{children}</Fragment>
      </div>
    </main>
  </Scope.Provider>;
}

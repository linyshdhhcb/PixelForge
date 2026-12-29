"use client";
import { uiText } from "../../shared/i18n/locale";

import { BrowserSettings, BrowserStudio } from "./browser-studio";
import { useEffect, useState } from "react";
import { repository, samples } from "../../shared/demo";
import { useWorkspace } from "../../shared/layout/app-shell";
import { ProjectCard } from "../projects/project-card";
import type { ProjectSummary } from "../projects/project-session";

const startSections = {
  "zh-CN": "本地启动", ja: "クイックスタート", ko: "빠른-시작", es: "inicio-rápido",
  "pt-BR": "início-rápido", ru: "быстрый-старт",
};

function PublicProjects() {
  const { locale, query } = useWorkspace();
  const [projects, setProjects] = useState<ProjectSummary[]>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch(samples + "/projects.json", { signal: controller.signal })
      .then(response => {
        if (!response.ok) throw Error("Project catalog unavailable");
        return response.json();
      })
      .then(data => setProjects(data.projects))
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, []);
  const matches = projects?.filter(p => p.name.toLowerCase().includes(query.trim().toLowerCase()));
  if (failed) return <p role="alert">{uiText(locale, "项目加载失败，请刷新重试。", "Reload to retry loading projects.")}</p>;
  if (!matches) return <p role="status">{uiText(locale, "正在加载项目…", "Loading projects…")}</p>;
  if (!matches.length) return <p role="status">{uiText(locale, "没有匹配的项目", "No matching projects")}</p>;
  return <div className="pf-card-grid">{matches.map(project =>
    <ProjectCard key={project.id} project={project} locale={locale} />
  )}</div>;
}

export function PublicWorkspace({ route }: { route: "studio" | "integrations" | "settings" }) {
  const { locale } = useWorkspace();
  const titles = {
    studio: uiText(locale, "项目", "Projects"),
    integrations: uiText(locale, "MCP 接入", "MCP Integration"),
    settings: uiText(locale, "模型与 Agent", "Models and Agent"),
  };
  const mcp = route === "integrations";
  const guide = locale === "en" ? "#quick-start" : "/blob/main/README." + locale + ".md#" + startSections[locale];
  return <div className="pf-home"><div className="pf-dashboard pf-online-page"><main className="pf-main">
    <section className="pf-section">
      <div className="pf-section-heading">
        <h2 id="studio-projects-title" tabIndex={-1}>{titles[route]}</h2>
        {mcp && <a href={repository + guide}>{uiText(locale, "查看本地启动指南", "Local setup guide")}</a>}
      </div>
      {route === "studio" ? <><BrowserStudio /><PublicProjects /></> : mcp ? <p className="pf-empty">
        {uiText(locale, "MCP 需要连接本地服务。启动 PixelForge 后，在「MCP 接入」复制客户端配置。", "Start PixelForge locally and open MCP Integration to copy the client configuration.")}
      </p> : <BrowserSettings />}
    </section>
  </main></div></div>;
}

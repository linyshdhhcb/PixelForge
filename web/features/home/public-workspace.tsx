"use client";

import { useEffect, useState } from "react";
import { repository, samples } from "../../shared/demo";
import { useWorkspace } from "../../shared/layout/app-shell";
import { ProjectCard } from "../projects/project-card";
import type { ProjectSummary } from "../projects/project-session";

function PublicProjects() {
  const { locale, query } = useWorkspace();
  const zh = locale === "zh-CN";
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
  if (failed) return <p role="alert">{zh ? "项目加载失败，请刷新重试。" : "Reload to retry loading projects."}</p>;
  if (!matches) return <p role="status">{zh ? "正在加载项目…" : "Loading projects…"}</p>;
  if (!matches.length) return <p role="status">{zh ? "没有匹配的项目" : "No matching projects"}</p>;
  return <div className="pf-card-grid">{matches.map(project =>
    <ProjectCard key={project.id} project={project} locale={locale} />
  )}</div>;
}

export function PublicWorkspace({ route }: { route: "studio" | "integrations" | "settings" }) {
  const zh = useWorkspace().locale === "zh-CN";
  const titles = zh ? { studio: "项目", integrations: "MCP 接入", settings: "模型与 Agent" }
    : { studio: "Projects", integrations: "MCP Integration", settings: "Models and Agent" };
  const mcp = route === "integrations";
  const guide = zh ? "/blob/main/README.zh-CN.md#本地启动" : "#quick-start";
  return <div className="pf-home"><div className="pf-dashboard"><main className="pf-main">
    <section className="pf-section">
      <div className="pf-section-heading">
        <h2 id="studio-projects-title" tabIndex={-1}>{titles[route]}</h2>
        {route !== "studio" && <a href={repository + guide}>{zh ? "查看本地启动指南" : "Local setup guide"}</a>}
      </div>
      {route === "studio" ? <PublicProjects /> : <p className="pf-empty">
        {mcp ? (zh ? "MCP 需要连接本地服务。启动 PixelForge 后，在「MCP 接入」复制客户端配置。" :
          "Start PixelForge locally and open MCP Integration to copy the client configuration.") :
          (zh ? "在线体验版不接收密钥。启动本地版后，在「模型与 Agent」配置模型或选择本地 Agent。" :
          "The online demo does not collect API keys. Open Models and Agent locally to configure a model or choose a local Agent.")}
      </p>}
    </section>
  </main></div></div>;
}

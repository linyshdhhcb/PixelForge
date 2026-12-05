"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { Project } from "../studio-session";
import { api } from "../workspace-api";
import { useWorkspace } from "../workspace-shell";
import "../studio/studio.css";
import "../library/library.css";

const strings = {
  "zh-CN": {
    title: "MCP 接入", project: "授权项目", select: "选择项目", directory: "PixelForge 仓库绝对路径",
    available: "本地 API 可访问", loading: "正在检查本地 API…", unavailable: "无法连接本地 API",
    help: "配置获授权的项目和本地仓库目录。MCP 使用 stdio，通过同一 API、任务队列和 Worker 完成交付。",
    copy: "复制配置", copied: "已复制", copyFailed: "复制失败，请手动复制配置。", open: "查看项目任务",
  },
  en: {
    title: "MCP integration", project: "Authorized project", select: "Choose a project", directory: "Absolute PixelForge repository path",
    available: "Local API reachable", loading: "Checking the local API…", unavailable: "Local API unavailable",
    help: "Select the authorized project and enter the local repository path. MCP uses stdio and the same API, queue and worker.",
    copy: "Copy configuration", copied: "Copied", copyFailed: "Copy failed. Copy the configuration manually.", open: "View project runs",
  },
} as const;

export default function IntegrationsPage() {
  const { locale } = useWorkspace();
  const t = strings[locale];
  const [projects, setProjects] = useState<Project[]>();
  const [failed, setFailed] = useState(false);
  const [project, setProject] = useState("");
  const [directory, setDirectory] = useState("");
  const [clipboard, setClipboard] = useState<"idle" | "success" | "failure">("idle");
  useEffect(() => {
    const controller = new AbortController();
    void api<{ projects: Project[] }>("/api/v1/projects", { signal: controller.signal }).then(({ projects }) => {
      if (!controller.signal.aborted) setProjects(projects);
    }, () => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, []);
  const root = directory.trim().replace(/[\\/]+$/, "");
  const absolute = /^(?:[A-Za-z]:[\\/]|\/)/.test(root);
  const script = `${root}/src/client/mcp.ts`;
  const selected = projects?.some(item => item.id === project);
  const env = { PIXELFORGE_MCP_PROJECT_ID: project };
  const json = JSON.stringify({ mcpServers: { pixelforge: { command: "bun", args: ["run", script], env } } }, null, 2);
  const toml = `[mcp_servers.pixelforge]\ncommand = "bun"\nargs = ["run", ${JSON.stringify(script)}]\n\n[mcp_servers.pixelforge.env]\nPIXELFORGE_MCP_PROJECT_ID = ${JSON.stringify(project)}`;
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); setClipboard("success"); }
    catch { setClipboard("failure"); }
  };
  return (
    <main className="pf-studio pf-studio-main pf-library">
      <header className="pf-studio-heading"><h1>{t.title}</h1><p>{t.help}</p></header>
      <section className="pf-studio-panel pf-library-detail">
        <p role="status">{failed ? t.unavailable : projects ? t.available : t.loading}</p>
        <div className="pf-library-filters">
          <label>{t.project}<select value={project} onChange={event => { setProject(event.target.value); setClipboard("idle"); }}>
            <option value="">{t.select}</option>
            {projects?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>
          <label>{t.directory}<input value={directory} onChange={event => { setDirectory(event.target.value); setClipboard("idle"); }} /></label>
        </div>
        {selected && <div><Link className="outline" href={`/studio?project=${encodeURIComponent(project)}#run-history`}>{t.open}</Link></div>}
        {selected && absolute && <>
          <h2>Codex</h2><pre>{toml}</pre><button className="outline" type="button" onClick={() => void copy(toml)}>{t.copy}</button>
          <h2>Claude Code</h2><pre>{json}</pre><button className="outline" type="button" onClick={() => void copy(json)}>{t.copy}</button>
          {clipboard !== "idle" && <p role="status">{clipboard === "success" ? t.copied : t.copyFailed}</p>}
        </>}
      </section>
    </main>
  );
}

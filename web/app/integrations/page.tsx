"use client";
import { defineCopy } from "../../shared/i18n/locale";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { Project } from "../../features/projects/project-session";
import { api } from "../../shared/api-client";
import { WorkspaceIcon as Icon } from "../../shared/ui/workspace-icon";
import { useWorkspace } from "../../shared/layout/app-shell";
import "../../shared/layout/studio.css";
import "./integrations.css";

const strings = defineCopy({
  "zh-CN": {
    title: "MCP 接入", intro: "让 Codex 或 Claude Code 使用指定项目的素材生成与交付工具。",
    settings: "连接设置", project: "授权项目", select: "选择项目", directory: "PixelForge 仓库绝对路径",
    available: "本地 API 可访问", loading: "正在检查本地 API…", unavailable: "本地 API 无法访问",
    workerOffline: "本地 API 可访问，Worker 离线，生产任务需等待 Worker 启动。",
    refresh: "重新检查", noProjects: "还没有可选的项目。", projectsFailed: "无法读取项目列表。", browse: "前往项目",
    transport: "连接方式", process: "由客户端启动本地 MCP 进程。", pathHint: "填写包含 src/client/mcp.ts 的仓库目录。",
    pathError: "请输入完整的绝对路径，例如 C:/Dev/PixelForge。",
    client: "客户端配置", clientChoice: "选择 MCP 客户端", empty: "先选择项目，再填写仓库绝对路径。",
    copy: "复制配置", copied: "配置已复制", copyFailed: "复制失败，请在配置框中手动选择并复制。", open: "查看项目任务",
    apply: "将配置写入客户端配置文件，然后重启客户端。", docs: "客户端配置说明",
  },
  en: {
    title: "MCP integration", intro: "Give Codex or Claude Code access to asset generation and delivery for a selected project.",
    settings: "Connection settings", project: "Authorized project", select: "Choose a project", directory: "Absolute PixelForge repository path",
    available: "Local API reachable", loading: "Checking the local API…", unavailable: "Local API unavailable",
    workerOffline: "Local API reachable. Worker offline. Start the worker to run production jobs.",
    refresh: "Check again", noProjects: "There are no projects to select.", projectsFailed: "Could not load projects.", browse: "View projects",
    transport: "Transport", process: "The client starts the local MCP process.", pathHint: "Enter the repository containing src/client/mcp.ts.",
    pathError: "Enter an absolute path, such as C:/Dev/PixelForge.",
    client: "Client configuration", clientChoice: "Choose an MCP client", empty: "Choose a project and enter the absolute repository path.",
    copy: "Copy configuration", copied: "Configuration copied", copyFailed: "Copy failed. Select and copy the configuration manually.", open: "View project runs",
    apply: "Add this configuration to your client’s configuration file, then restart the client.", docs: "Client setup guide",
  },
});

const clients = {
  codex: { name: "Codex", icon: "/icons/agents/codex.svg", format: "TOML", file: "config.toml", docs: "https://developers.openai.com/codex/mcp" },
  claude: { name: "Claude Code", icon: "/icons/agents/claude-code.svg", format: "JSON", file: ".mcp.json", docs: "https://code.claude.com/docs/en/mcp" },
} as const;

type Client = keyof typeof clients;
type Health = "checking" | "available" | "workerOffline" | "unavailable";

function mcpEntry(directory: string) {
  const path = directory.trim();
  const windows = /^[A-Za-z]:[\\/]|^\\\\/.test(path);
  const root = windows ? path.replace(/\\/g, "/") : path;
  if (/[\u0000-\u001f\u007f]/.test(root) || !/^(?:[A-Za-z]:\/|\/(?!\/)|\/\/[^/]+\/[^/]+)/.test(root)) return null;
  return root.replace(/\/+$/, "") + "/src/client/mcp.ts";
}

function configuration(client: Client, project: string, entry: string) {
  if (client === "claude") return JSON.stringify({
    mcpServers: { pixelforge: { command: "bun", args: ["run", entry], env: { PIXELFORGE_MCP_PROJECT_ID: project } } },
  }, null, 2);

  return [
    "[mcp_servers.pixelforge]",
    'command = "bun"',
    'args = ["run", ' + JSON.stringify(entry) + "]",
    "",
    "[mcp_servers.pixelforge.env]",
    "PIXELFORGE_MCP_PROJECT_ID = " + JSON.stringify(project),
  ].join("\n");
}

export default function IntegrationsPage() {
  const { locale } = useWorkspace();
  const t = strings[locale];
  const [projects, setProjects] = useState<Project[]>();
  const [projectsFailed, setProjectsFailed] = useState(false);
  const [health, setHealth] = useState<Health>("checking");
  const [refresh, setRefresh] = useState(0);
  const [project, setProject] = useState("");
  const [directory, setDirectory] = useState("");
  const [client, setClient] = useState<Client>("codex");
  const [clipboard, setClipboard] = useState<{ snippet: string; copied: boolean }>();

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    void api<{ ok: boolean; worker?: { online?: boolean } }>("/api/v1/health", options).then(({ ok, worker }) => {
      if (!controller.signal.aborted) setHealth(worker?.online === false ? "workerOffline" : ok ? "available" : "unavailable");
    }, () => { if (!controller.signal.aborted) setHealth("unavailable"); });
    void api<{ projects: Project[] }>("/api/v1/projects", options).then(({ projects }) => {
      if (!controller.signal.aborted) { setProjects(projects); setProjectsFailed(false); }
    }, () => { if (!controller.signal.aborted) { setProjects(undefined); setProjectsFailed(true); } });
    return () => controller.abort();
  }, [refresh]);

  const entry = mcpEntry(directory);
  const invalidPath = Boolean(directory.trim() && !entry);
  const selected = projects?.some(item => item.id === project) ?? false;
  const snippet = selected && entry ? configuration(client, project, entry) : "";
  const current = clients[client];
  const feedback = clipboard?.snippet === snippet ? clipboard : undefined;

  function recheck() {
    setHealth("checking");
    setRefresh(value => value + 1);
  }

  async function copy() {
    if (!snippet) return;
    try {
      await navigator.clipboard.writeText(snippet);
      setClipboard({ snippet, copied: true });
    } catch {
      setClipboard({ snippet, copied: false });
    }
  }

  return <main className="pf-studio pf-studio-main pf-integrations">
    <header className="pf-mcp-heading">
      <div>
        <h1><Icon name="link" />{t.title}</h1>
        <p>{t.intro}</p>
      </div>
      <div className="pf-mcp-probe">
        <p role="status" data-health={health}>
          <Icon name={health === "available" ? "check-round" : health === "checking" ? "clock" : "alert"} />
          {health === "checking" ? t.loading : t[health]}
        </p>
        <button className="outline" type="button" aria-label={t.refresh} title={t.refresh} disabled={health === "checking"} onClick={recheck}>
          <Icon name="refresh" />
        </button>
      </div>
    </header>

    <div className="pf-mcp-workbench">
      <section className="pf-mcp-panel pf-mcp-settings" aria-labelledby="mcp-settings-title">
        <h2 id="mcp-settings-title"><Icon name="settings" />{t.settings}</h2>
        <div className="pf-mcp-fields">
          <label>{t.project}
            <select value={selected ? project : ""} disabled={!projects?.length}
              onChange={event => { setProject(event.target.value); setClipboard(undefined); }}>
              <option value="">{t.select}</option>
              {projects?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          {projectsFailed && <p className="pf-mcp-error" role="alert">{t.projectsFailed}</p>}
          {projects?.length === 0 && <p className="pf-mcp-field-note">{t.noProjects} <Link href="/studio">{t.browse}</Link></p>}
          <label>{t.directory}
            <input value={directory} name="repository-path" autoComplete="off" spellCheck={false} placeholder="C:/Dev/PixelForge"
              aria-invalid={invalidPath || undefined} aria-describedby="mcp-path-note"
              onChange={event => { setDirectory(event.target.value); setClipboard(undefined); }} />
          </label>
          <p id="mcp-path-note" className={invalidPath ? "pf-mcp-error" : "pf-mcp-field-note"} aria-live="polite">
            {invalidPath ? t.pathError : t.pathHint}
          </p>
        </div>
        <div className="pf-mcp-transport">
          <div><span>{t.transport}</span><code>stdio</code></div>
          <p>{t.process}</p>
        </div>
        {selected && <Link className="outline pf-mcp-open" href={"/studio?project=" + encodeURIComponent(project) + "#run-history"}>
          <Icon name="clipboard" />{t.open}<Icon name="arrow" />
        </Link>}
      </section>

      <section className="pf-mcp-panel pf-mcp-client" aria-labelledby="mcp-client-title">
        <h2 id="mcp-client-title"><Icon name="link" />{t.client}</h2>
        <div className="pf-mcp-client-pick" role="group" aria-label={t.clientChoice}>
          {(Object.keys(clients) as Client[]).map(key => <button type="button" key={key} aria-pressed={client === key}
            onClick={() => { setClient(key); setClipboard(undefined); }}>
            <span className="pf-mcp-client-name">
              {clients[key].name}<img src={clients[key].icon} alt="" width={17} height={17} />
            </span>
            <small>{clients[key].format}</small>
          </button>)}
        </div>
        <div className="pf-mcp-code">
          <header>
            <h3 className="pf-mcp-client-name">{current.name}<img src={current.icon} alt="" width={17} height={17} /></h3>
            <code>{current.file}</code>
          </header>
          {snippet ? <pre tabIndex={0} aria-label={current.name + " " + t.client}><code>{snippet}</code></pre>
            : <p className="pf-mcp-empty"><Icon name="clipboard" />{t.empty}</p>}
        </div>
        {snippet && <p className="pf-mcp-field-note">{t.apply}</p>}
        <div className="pf-mcp-actions">
          <a href={current.docs} target="_blank" rel="noreferrer" className="pf-mcp-docs">{t.docs}<Icon name="arrow" /></a>
          <button className="primary" type="button" onClick={() => void copy()} disabled={!snippet}>
            <Icon name={feedback?.copied ? "check" : "clipboard"} />{t.copy}
          </button>
        </div>
        {feedback && <p className={feedback.copied ? "pf-mcp-copied" : "pf-mcp-error"} role={feedback.copied ? "status" : "alert"}>
          {feedback.copied ? t.copied : t.copyFailed}
        </p>}
      </section>
    </div>
  </main>;
}

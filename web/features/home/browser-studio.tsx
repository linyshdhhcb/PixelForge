"use client";
import { translator, type Locale } from "../../shared/i18n/locale";

import { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useWorkspace } from "../../shared/layout/app-shell";
import { WorkspaceIcon as Icon } from "../../shared/ui/workspace-icon";
import { chat, configure, currentModel, endpoint } from "./browser-generation";
import {
  browserSession, connectionError, generateBatch, loadBatches, pendingBrief,
  removeBatch, serverSession, subscribe, type Notice,
} from "./browser-session";
import "./browser-studio.css";

function explain(notice: Notice, locale: Locale) {
  const t = translator(locale);
  switch (notice) {
    case "": return "";
    case "endpoint": return t("请填写 HTTPS 地址，不能包含密钥、查询参数或片段。", "Use an HTTPS URL without credentials, query or fragment.");
    case "connected": return t("连接成功，配置已生效。", "Connected and configured.");
    case "saved": return t("已在当前页面启用。", "Enabled for this page session.");
    case "model": return t("请先保存模型配置。", "Save your model first.");
    case "drawing": return t("模型未返回有效的 PixelBolt 绘图指令。请简化需求或更换模型重试。", "Invalid PixelBolt drawing. Simplify the prompt or change model.");
    case "storage": return t("浏览器存储不可用或空间不足，请检查站点权限。", "Check browser storage permissions and quota.");
    case "format": return t("未收到有效的 Chat 回复，请检查模型。", "Invalid chat response. Check your model.");
    case "network": return t("连接失败或超时。请确认服务允许浏览器跨域请求（CORS）。", "Connection failed or timed out. Check browser access (CORS).");
    default: return notice.http + t(" · 请检查模型、密钥、额度和接口地址。", " · Check model, key, quota and endpoint.");
  }
}

export function BrowserSettings() {
  const { locale } = useWorkspace();
  const t = translator(locale);
  const [base, setBase] = useState(currentModel()?.base ?? "https://api.openai.com/v1");
  const [model, setModel] = useState(currentModel()?.model ?? "");
  const [key, setKey] = useState(currentModel()?.key ?? "");
  const [saved, setSaved] = useState(!!currentModel());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Notice>("");
  function invalidate() { configure(); setSaved(false); setMessage(""); }
  async function save(test: boolean) {
    const config = { base: base.trim(), model: model.trim(), key: key.trim() };
    try { endpoint(config.base); } catch {
      setMessage("endpoint"); return;
    }
    if (!config.model || !config.key) return;
    setMessage(""); setBusy(true);
    try {
      if (test) await chat(config);
      configure(config);
      setSaved(true);
      setMessage(test ? "connected" : "saved");
    } catch (error) { setMessage(connectionError(error)); }
    finally { setBusy(false); }
  }
  return <form className="pf-browser" onSubmit={e => { e.preventDefault(); void save(false); }}>
    <h3><Icon name="settings" />{t("Chat · OpenAI Compatible", "Chat · OpenAI Compatible")}</h3>
    <p>{t("仅填写可信服务地址。浏览器会向该地址直发密钥和需求，服务须支持 CORS，测试和生成可能产生费用。建议使用限额密钥。", "Use a trusted CORS-enabled endpoint. It receives your key and prompt directly. Testing and generation may cost money. Use a restricted key.")}</p>
    <label>{t("Base URL", "Base URL")}<input required type="url" value={base} disabled={busy} onChange={e => { invalidate(); setBase(e.target.value); setKey(""); }} /></label>
    <label>{t("Chat 模型", "Chat model")}<input required placeholder="gpt-4o-mini" disabled={busy} value={model} onChange={e => { invalidate(); setModel(e.target.value); }} /></label>
    <label>{t("API Key", "API Key")}<input required type="password" autoComplete="off" disabled={busy} value={key} onChange={e => { invalidate(); setKey(e.target.value); }} /></label>
    <p>{t("密钥只在页面内存中保留。刷新或关闭后需重新配置。", "Credentials stay in memory until refresh or close.")}</p>
    <div className="pf-browser-actions">
      <button disabled={busy || !model.trim() || !key.trim()}>{t("保存配置", "Save")}</button>
      <button type="button" disabled={busy || !model.trim() || !key.trim()} onClick={() => void save(true)}>{t("测试并保存", "Test and save")}</button>
      <button type="button" disabled={busy} onClick={() => { invalidate(); setKey(""); }}>{t("清除密钥", "Clear key")}</button>
      {saved && <Link href="/studio">{t("进入项目", "Open projects")} →</Link>}
    </div>
    <output>{busy ? t("正在测试…", "Testing…") : explain(message, locale)}</output>
  </form>;
}

export function BrowserStudio() {
  const { locale, query } = useWorkspace();

  const t = translator(locale);
  const session = useSyncExternalStore(subscribe, browserSession, serverSession);
  const { busy, task, error, unsaved } = session;
  const rows = unsaved ? [unsaved, ...(session.rows ?? [])] : session.rows ?? [];
  const generating = busy && !session.deleting;
  const [project, setProject] = useState("");
  const [prompt, setPrompt] = useState("");
  const [size, setSize] = useState(32);
  const [settings, setSettings] = useState(false);
  useEffect(() => {
    let pending: string | null = null;
    try { pending = sessionStorage.getItem(pendingBrief); } catch {}
    const current = browserSession().task;
    if (current) {
      setSize(current.size);
      setProject(current.project);
    }
    setPrompt(pending ?? current?.prompt ?? "");
    setSettings(!currentModel());
    void loadBatches();
  }, []);
  const names = [...new Set(rows.map(row => row.project))];
  const shown = rows.filter(row => row === unsaved || ((!project.trim() || row.project === project.trim()) &&
    row.project.toLowerCase().includes(query.trim().toLowerCase())));
  function generate(retry = false) {
    if (!currentModel()) setSettings(true);
    if (retry && task) setProject(task.project);
    void generateBatch({ project: project.trim(), prompt, size }, retry);
  }
  return <>
    <div className="pf-browser">
      <h3><Icon name="sparkle" />PixelBolt · {t("浏览器工作区", "Browser workspace")}</h3>
      <p>{t("每次生成 1–4 张静态 PNG。项目按名称归组，仅存于本浏览器，清除站点数据会丢失，请及时下载。", "Generate 1–4 static PNGs. Projects are grouped by name in this browser only. Download before clearing site data.")}</p>
      <details open={settings} onToggle={e => setSettings(e.currentTarget.open)}>
        <summary>{t("配置 Chat 模型", "Configure Chat model")}</summary>
        {settings && <BrowserSettings />}
      </details>
      <form onSubmit={e => { e.preventDefault(); void generate(); }}>
        <div className="pf-browser-fields">
          <label>{t("项目名称", "Project name")}<input required maxLength={80} disabled={busy} value={project} onChange={e => setProject(e.target.value)} placeholder={t("输入新名称或选择下方项目", "Name a new project or select below")} /></label>
          <label>{t("尺寸", "Size")}<select disabled={busy} value={size} onChange={e => setSize(Number(e.target.value))}>{[16,24,32,48,64].map(n => <option key={n} value={n}>{n} × {n}</option>)}</select></label>
        </div>
        <label>{t("素材需求", "Asset brief")}<textarea required rows={3} maxLength={8000} disabled={busy} value={prompt} onChange={e => setPrompt(e.target.value)} placeholder={t("例如，红宝石长剑和蓝色法力药水", "Ruby sword and blue mana potion")} /></label>
        <div className="pf-browser-actions">
          <button disabled={!session.rows || !!unsaved || busy || !project.trim() || !prompt.trim()}>{generating ? t("正在生成…", "Generating…") : names.includes(project.trim()) ? t("追加素材", "Add assets") : t("创建项目并生成", "Create and generate")}</button>
        </div>
      </form>
      {generating && task && <p role="status">{t("正在生成…", "Generating…")} · {task.project}</p>}
      {!busy && (error || !!task?.failed.length) && <div role="alert">
        {error && <div>{explain(error, locale)}</div>}
        {unsaved && <div>{t("尚未保存，请先下载图片再删除此批。", "Unsaved. Download the images before deleting this batch.")}</div>}
        {!!task?.failed.length && <>
          <div>{task.project} · {t("失败项", "Failed items")} · {task.failed.join(", ")}</div>
          {task.failed.length > task.retry.length && <div>{t("缺少名称或重名的素材请单独描述后生成。", "Describe unnamed or duplicate items separately to generate them.")}</div>}
          {!!task.retry.length && <div className="pf-browser-actions">
            <button type="button" disabled={!!unsaved} onClick={() => generate(true)}>{t("重试失败项", "Retry failed")}</button>
            <span>{t("只发送以下名称，可能产生费用。", "Only these names will be sent. Charges may apply.")} {task.retry.join(", ")}</span>
          </div>}
        </>}
      </div>}
      {!!names.length && <div className="pf-browser-actions">
        <button disabled={busy} onClick={() => setProject("")}>{t("全部项目", "All projects")}</button>
        {names.map(name => <button key={name} disabled={busy} aria-pressed={name === project.trim()} onClick={() => setProject(name)}>{name}</button>)}
      </div>}
      {shown.map(row => <article key={row.id}>
        <h3>{row.project}</h3><p>{row.prompt}</p>
        <div className="pf-sprites">{row.sprites.map((item,i) => <a key={i} href={item.png} download={item.name + ".png"}>
          <img alt={item.name} src={item.png} /><span>{item.name}</span><small>↓ PNG · {item.size} × {item.size}</small>
        </a>)}</div>
        <button disabled={busy} onClick={() => {
          if (!confirm(t("删除这一批素材？此操作不可撤销。", "Delete this batch permanently?"))) return;
          void removeBatch(row.id);
        }}>{t("删除此批", "Delete batch")}</button>
      </article>)}
    </div>
    <div className="pf-section-heading"><h2>{t("示例项目", "Sample projects")}</h2></div>
  </>;
}

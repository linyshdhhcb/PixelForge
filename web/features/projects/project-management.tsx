"use client";
import { translator, type Locale } from "../../shared/i18n/locale";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { ProjectSummary } from "./project-session";
import { api } from "../../shared/api-client";
import { forgetProjectPlanning } from "./project-planning";

export type ProjectChange = (id: string, name: string | null) => void;
export function updateProjectList(projects: ProjectSummary[], id: string, name: string | null) {
  if (name === null) return projects.filter(project => project.id !== id);
  return projects.map(project => project.id === id ? { ...project, name } : project);
}

export function ProjectManagementDialog({ project, mode, locale, close, changed }: {
  project: ProjectSummary; mode: "edit" | "delete"; locale: Locale; close: () => void; changed: ProjectChange;
}) {
  const t = translator(locale);
  const removing = mode === "delete";
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const title = useId();
  const details = useId();
  const [name, setName] = useState(project.name);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    if (removing) cancel.current?.focus(); else { field.current?.focus(); field.current?.select(); }
    return () => { element.close(); };
  }, [removing]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (sending.current) return;
    const next = name.trim();
    if (!removing && !next) { setError(t("请输入项目名称。", "Enter a project name.")); field.current?.focus(); return; }
    sending.current = true;
    setBusy(true); setError("");
    try {
      await api(`/api/v1/projects/${encodeURIComponent(project.id)}`, {
        method: removing ? "DELETE" : "PATCH", headers: { "content-type": "application/json" },
        body: JSON.stringify({ expectedName: project.name, ...(!removing && { name: next }) }),
      });
    } catch (failure) {
      const code = failure instanceof Error ? failure.message : "";
      if (!(removing && code === "not_found")) {
        setError(code === "project_busy" ? t("项目有任务正在运行。请先等待任务结束或在生产页取消任务。", "Wait for running tasks to finish or cancel them on the Production page.")
          : code === "revision_conflict" ? t("项目名称已被修改，请刷新页面后重试。", "The name has changed. Refresh the page and try again.")
          : t("操作失败，请重试。", "The change could not be saved. Try again."));
        sending.current = false; setBusy(false); return;
      }
    }
    if (removing) forgetProjectPlanning(project.id);
    dialog.current?.close();
    close();
    changed(project.id, removing ? null : next);
  }

  return <dialog ref={dialog} className="pf-project-dialog" aria-labelledby={title} aria-describedby={removing ? details : undefined}
    onCancel={event => { event.preventDefault(); if (!sending.current) close(); }}>
    <form onSubmit={submit}>
      <h2 id={title}>{removing ? t("永久删除项目？", "Permanently delete project?") : t("编辑项目", "Edit project")}</h2>
      {removing ? <p id={details}>{t("将删除「", "This will delete “")}<strong>{project.name}</strong>
        {t("」及其素材、修订、任务记录和导出包。此操作无法撤销。", "” and its assets, revisions, task history, and export packages. This cannot be undone.")}</p>
        : <label>{t("项目名称", "Project name")}<input ref={field} name="name" autoComplete="off" required maxLength={120}
          value={name} disabled={busy} onChange={event => setName(event.target.value)} /></label>}
      {error && <p className="pf-project-error" role="alert">{error}</p>}
      <div className="pf-project-dialog-actions">
        <button ref={cancel} type="button" className="outline" disabled={busy} onClick={close}>{t("取消", "Cancel")}</button>
        <button type="submit" className={removing ? "pf-project-danger" : "primary"} disabled={busy}>{busy ? t("处理中…", "Working…") :
          removing ? t("永久删除", "Delete permanently") : t("保存名称", "Save name")}</button>
      </div>
    </form>
  </dialog>;
}

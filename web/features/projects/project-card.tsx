"use client";
import { sampleFile } from "../../shared/demo";

import { useState } from "react";
import { ProjectManagementDialog, type ProjectChange } from "./project-management";
import Link from "next/link";
import { legacyProjectLink } from "./project-workspace-links";
import { homeCopy } from "../home/home-copy";
import type { ProjectSummary } from "./project-session";
import { WorkspaceIcon as Icon } from "../../shared/ui/workspace-icon";

type Locale = keyof typeof homeCopy;
const dates = {
  "zh-CN": new Intl.DateTimeFormat("zh-CN", { month: "short", day: "numeric" }),
  en: new Intl.DateTimeFormat("en", { month: "short", day: "numeric" }),
};

export function ProjectCard({ project, locale, section, changed }: { project: ProjectSummary; locale: Locale; section?: string; changed?: ProjectChange }) {
  const { count, openProject } = homeCopy[locale];
  const id = encodeURIComponent(project.id);
  const updated = new Date(project.lastActivityAt);
  const href = project.sample === "demo" ? "/starter" : project.sample ? "/library?project=" + id : legacyProjectLink(project.id, section ?? "");

  const [mode, setMode] = useState<"edit" | "delete" | null>(null);
  const edit = locale === "en" ? "Edit project" : "编辑项目";
  const remove = locale === "en" ? "Delete project" : "删除项目";
  return <div className="pf-project-tile"><Link className="pf-card pf-recent-card" href={href}>
    <span className="pf-card-art">
      {project.coverFileId
        ? <img className="pf-project-cover" alt="" width={320} height={126} loading="lazy" decoding="async"
          src={sampleFile(`/api/v1/projects/${id}/media/${encodeURIComponent(project.coverFileId)}`)} />
        : <span className="pf-cover-placeholder"><Icon name="folder" /></span>}
    </span>
    <span className="pf-card-body">
      <strong title={project.name}>{project.name}</strong>
      <span className="pf-meta">
        <span><Icon name="layers" />{project.assetCount} {count}</span>
        {!Number.isNaN(updated.getTime()) && <span><Icon name="calendar" /><time dateTime={project.lastActivityAt}>{dates[locale].format(updated)}</time></span>}
      </span>
      <span className="pf-card-action">{openProject}<Icon name="arrow" /></span>
    </span>
  </Link>
    {changed && <div className="pf-project-tools">
      <button type="button" title={edit} aria-label={edit + " · " + project.name} onClick={() => setMode("edit")}><Icon name="edit" /></button>
      <button type="button" title={remove} aria-label={remove + " · " + project.name} onClick={() => setMode("delete")}><Icon name="trash" /></button>
    </div>}
    {mode && changed && <ProjectManagementDialog project={project} locale={locale} mode={mode} changed={changed} close={() => setMode(null)} />}
  </div>;
}

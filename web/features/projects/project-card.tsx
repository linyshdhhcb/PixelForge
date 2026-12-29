"use client";
import { uiText } from "../../shared/i18n/locale";
import { sampleFile } from "../../shared/demo";

import { useEffect, useState } from "react";
import { ProjectManagementDialog, type ProjectChange } from "./project-management";
import { IntentLink as Link } from "../../shared/ui/intent-link";
import { legacyProjectLink } from "./project-workspace-links";
import { homeCopy } from "../home/home-copy";
import type { ProjectSummary } from "./project-session";
import { WorkspaceIcon as Icon } from "../../shared/ui/workspace-icon";

type Locale = keyof typeof homeCopy;
const dates = new Map<Locale, Intl.DateTimeFormat>();
function cardDate(locale: Locale) {
  if (!dates.has(locale)) dates.set(locale, new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }));
  return dates.get(locale)!;
}

export function ProjectCard({ project, locale, section, changed }: { project: ProjectSummary; locale: Locale; section?: string; changed?: ProjectChange }) {
  const { count, openProject } = homeCopy[locale];
  const id = encodeURIComponent(project.id);
  const updated = new Date(project.lastActivityAt);
  const [resume,setResume]=useState("");
  useEffect(()=>{
    try{
      const path=sessionStorage.getItem("pf:resume:"+project.id);
      if(path?.startsWith("/studio/projects/"+id+"/")&&!project.sample&&!section)setResume(path);
    }catch{}
  },[id,project.id,project.sample,section]);
  const href = project.sample === "demo" ? "/starter" : project.sample ? "/library?project=" + id : legacyProjectLink(project.id, section ?? "");

  const [mode, setMode] = useState<"edit" | "delete" | null>(null);
  const edit = uiText(locale, "编辑项目", "Edit project");
  const remove = uiText(locale, "删除项目", "Delete project");
  return <div className="pf-project-tile"><Link className="pf-card pf-recent-card" href={resume||href}>
    <span className="pf-card-art">
      {project.coverFileId
        ? <img className="pf-project-cover" alt="" width={320} height={126} loading="lazy" decoding="async"
          src={sampleFile(`/api/v1/projects/${id}/media/${encodeURIComponent(project.coverFileId)}`)} />
        : <span className="pf-cover-placeholder"><Icon name="folder" /></span>}
    </span>
    <span className="pf-card-body">
      <strong className="pf-card-title" title={project.name}>{project.name}</strong>
      <span className="pf-meta">
        {project.activeJobs?<span><Icon name="clock"/>{uiText(locale, "任务进行中", "In progress")} · {project.activeJobs}</span>:<span><Icon name="layers" />{project.assetCount} {count}</span>}
        {!Number.isNaN(updated.getTime()) && <span><Icon name="calendar" /><time dateTime={project.lastActivityAt}>{cardDate(locale).format(updated)}</time></span>}
      </span>
      <span className="pf-card-action">{resume?(uiText(locale, "继续任务", "Resume task")):openProject}<Icon name="arrow" /></span>
    </span>
  </Link>
    {changed && <div className="pf-project-tools">
      <button type="button" title={edit} aria-label={edit + " · " + project.name} onClick={() => setMode("edit")}><Icon name="edit" /></button>
      <button type="button" title={remove} aria-label={remove + " · " + project.name} onClick={() => setMode("delete")}><Icon name="trash" /></button>
    </div>}
    {mode && changed && <ProjectManagementDialog project={project} locale={locale} mode={mode} changed={changed} close={() => setMode(null)} />}
  </div>;
}

"use client";
import { formatMessage, uiText } from "../../shared/i18n/locale";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { studioCopy } from "../../shared/copy/studio-copy";
import { projectIdPattern, type ProjectSummary } from "./project-session";
import { updateProjectList } from "./project-management";
import { ProjectCard } from "./project-card";
import { api } from "../../shared/api-client";
import { useWorkspace } from "../../shared/layout/app-shell";
import { legacyProjectLink } from "./project-workspace-links";

export function StudioEntry() {
  const search = useSearchParams();
  const router = useRouter();
  const project = search.get("project");
  const legacy = Boolean(project && projectIdPattern.test(project));
  useEffect(() => {
    if (legacy && project) router.replace(legacyProjectLink(project, window.location.hash, search));
  }, [legacy, project, router, search]);
  return legacy ? null : <StudioProjects />;
}

function StudioProjects() {
  const { locale, hash, query, clearSearch } = useWorkspace();
  const ui = studioCopy[locale];
  const section = ["#run-history", "#quality", "#download"].includes(hash) ? hash : undefined;
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [canManage, setCanManage] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void api<{ projects: ProjectSummary[]; canManage?: boolean }>("/api/v1/projects", { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) { setProjects(result.projects); setCanManage(result.canManage !== false); }
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [attempt]);

  const term = query.trim().toLocaleLowerCase(locale);
  const matches = projects?.filter(project => !term || (project.name + " " + project.id).toLocaleLowerCase(locale).includes(term));
  return (
    <main className="pf-studio pf-studio-main">
      <header className="pf-studio-heading pf-stage-heading pf-page-banner pf-projects-banner">
        <h1 id="studio-projects-title" tabIndex={-1}>{ui.title}</h1>
        <Link className={projects?.length ? "outline" : "primary"} href="/#create">{ui.createAtHome}</Link>
      </header>
      <section aria-labelledby="studio-projects-title">
        {term && matches && <div className="pf-project-search-results">
          <span role="status">{formatMessage(uiText(locale, "匹配项目 {0} 个", "Matching projects {0}"), matches.length)}</span>
          <button type="button" className="outline" onClick={clearSearch}>{uiText(locale, "清除搜索", "Clear search")}</button>
        </div>}
        {failed ? <div className="pf-stage-empty" role="alert">
          <p>{ui.projectsUnavailable}</p>
          <button type="button" className="outline" onClick={() => { setFailed(false); setAttempt(value => value + 1); }}>{ui.tryAgain}</button>
        </div> : !projects?.length ? <div className="pf-stage-empty">
          <p role="status">{projects ? ui.noProjects : ui.projectsLoading}</p>
        </div> : <ul className="pf-card-grid pf-studio-project-list" role="list">
          {matches?.map(project => <li key={project.id}>
            <ProjectCard project={project} locale={locale} section={section} changed={canManage ? (id, name) => {
              setProjects(current => updateProjectList(current ?? [], id, name));
              if (name === null) document.getElementById("studio-projects-title")?.focus({ preventScroll: true });
            } : undefined} />
          </li>)}
        </ul>}
      </section>
    </main>
  );
}

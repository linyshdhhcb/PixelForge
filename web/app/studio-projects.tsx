"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { studioCopy } from "./studio-copy";
import { projectIdPattern, type ProjectSummary } from "./studio-session";
import { ProjectCard } from "./project-card";
import { api } from "./workspace-api";
import { useWorkspace } from "./workspace-shell";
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
  const { locale, hash } = useWorkspace();
  const ui = studioCopy[locale];
  const section = ["#run-history", "#quality", "#download"].includes(hash) ? hash : undefined;
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void api<{ projects: ProjectSummary[] }>("/api/v1/projects", { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) setProjects(result.projects);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [attempt]);

  return (
    <main className="pf-studio pf-studio-main">
      <header className="pf-studio-heading pf-stage-heading pf-page-banner pf-projects-banner">
        <h1 id="studio-projects-title">{ui.title}</h1>
        <Link className={projects?.length ? "outline" : "primary"} href="/#create">{ui.createAtHome}</Link>
      </header>
      <section aria-labelledby="studio-projects-title">
        {failed ? <div className="pf-stage-empty" role="alert">
          <p>{ui.projectsUnavailable}</p>
          <button type="button" className="outline" onClick={() => { setFailed(false); setAttempt(value => value + 1); }}>{ui.tryAgain}</button>
        </div> : !projects?.length ? <div className="pf-stage-empty">
          <p role="status">{projects ? ui.noProjects : ui.projectsLoading}</p>
        </div> : <ul className="pf-card-grid pf-studio-project-list" role="list">
          {projects.map(project => <li key={project.id}>
            <ProjectCard project={project} locale={locale} section={section} />
          </li>)}
        </ul>}
      </section>
    </main>
  );
}

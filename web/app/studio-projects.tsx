"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { studioCopy } from "./studio-copy";
import { projectIdPattern, type ProjectSummary } from "./studio-session";
import { StudioIcon } from "./studio-shell";
import { api } from "./workspace-api";
import { useWorkspace } from "./workspace-shell";
import { PropWorkbench } from "./workbench";

export function StudioEntry() {
  const project = useSearchParams().get("project");
  return project && projectIdPattern.test(project)
    ? <PropWorkbench key={project} projectId={project} />
    : <StudioProjects />;
}

function StudioProjects() {
  const { locale, hash } = useWorkspace();
  const ui = studioCopy[locale];
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const dates = new Intl.DateTimeFormat(locale, { dateStyle: "short" });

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
      <header className="pf-studio-heading"><h1>{ui.title}</h1></header>
      <section className="pf-studio-panel" aria-labelledby="studio-projects-title">
        <div className="pf-stage-heading">
          <h2 id="studio-projects-title">{ui.chooseProject}</h2>
          <Link className={projects?.length ? "outline" : "primary"} href="/#create">{ui.createAtHome}</Link>
        </div>
        {failed ? <div className="pf-stage-empty" role="alert">
          <p>{ui.restoreFailed}</p>
          <button type="button" className="outline" onClick={() => { setFailed(false); setAttempt(value => value + 1); }}>{ui.tryAgain}</button>
        </div> : !projects?.length ? <div className="pf-stage-empty">
          <p role="status">{projects ? ui.noProjects : ui.projectsLoading}</p>
        </div> : <ul className="pf-studio-project-list">
          {projects.map(project => {
            const section = ["#run-history", "#quality", "#download"].includes(hash) ? hash : project.assetCount ? "#results" : "";
            return <li key={project.id}>
              <Link href={`/studio?project=${encodeURIComponent(project.id)}${section}`}>
                <span className="pf-project-thumb">
                  {project.coverFileId ? <img alt="" width="42" height="42" loading="lazy"
                    src={`/api/v1/projects/${encodeURIComponent(project.id)}/media/${encodeURIComponent(project.coverFileId)}`} />
                    : <StudioIcon name="folder" />}
                </span>
                <span><strong>{project.name}</strong><small>{project.assetCount} {ui.assetCount} · {dates.format(new Date(project.lastActivityAt))}</small></span>
                <StudioIcon name="arrow" />
              </Link>
            </li>;
          })}
        </ul>}
      </section>
    </main>
  );
}

import Link from "next/link";
import { legacyProjectLink } from "./project-workspace-links";
import { homeCopy } from "./home-copy";
import type { ProjectSummary } from "./studio-session";
import { WorkspaceIcon as Icon } from "./workspace-icon";

type Locale = keyof typeof homeCopy;
const dates = {
  "zh-CN": new Intl.DateTimeFormat("zh-CN", { month: "short", day: "numeric" }),
  en: new Intl.DateTimeFormat("en", { month: "short", day: "numeric" }),
};

export function ProjectCard({ project, locale, section }: { project: ProjectSummary; locale: Locale; section?: string }) {
  const { count, openProject } = homeCopy[locale];
  const id = encodeURIComponent(project.id);
  const updated = new Date(project.lastActivityAt);
  const href = legacyProjectLink(project.id, section ?? "");

  return <Link className="pf-card pf-recent-card" href={href}>
    <span className="pf-card-art">
      {project.coverFileId
        ? <img className="pf-project-cover" alt="" width={320} height={126} loading="lazy" decoding="async"
          src={`/api/v1/projects/${id}/media/${encodeURIComponent(project.coverFileId)}`} />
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
  </Link>;
}

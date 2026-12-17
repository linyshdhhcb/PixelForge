import { Suspense, type ReactNode } from "react";
import { notFound } from "next/navigation";
import { projectIdPattern } from "../../../../features/projects/project-session";
import { ProjectWorkspace } from "../../../../features/project-workspace/project-shell";
import "../../../../shared/layout/studio.css";
import "../../../../features/project-workspace/styles/project-detail.css";
import "../../../../features/project-workspace/styles/project-workspace.css";
import "../../../../features/project-workspace/agent/agent-workbench.css";
import "../../../../features/project-workspace/creation/creation.css";
import "../../../../features/project-workspace/styles/workflow-tools.css";

export default async function ProjectLayout({ children, params }: {
  children: ReactNode;
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  if (!projectIdPattern.test(projectId)) notFound();
  return <Suspense><ProjectWorkspace key={projectId} projectId={projectId}>{children}</ProjectWorkspace></Suspense>;
}

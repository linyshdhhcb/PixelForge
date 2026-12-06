import { Suspense, type ReactNode } from "react";
import { notFound } from "next/navigation";
import { projectIdPattern } from "../../../studio-session";
import { ProjectWorkspace } from "../../../project-workspace/shell";
import "../../studio.css";
import "../../project-detail.css";
import "../../project-workspace.css";
import "../../agent-workbench.css";

export default async function ProjectLayout({ children, params }: {
  children: ReactNode;
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  if (!projectIdPattern.test(projectId)) notFound();
  return <Suspense><ProjectWorkspace key={projectId} projectId={projectId}>{children}</ProjectWorkspace></Suspense>;
}

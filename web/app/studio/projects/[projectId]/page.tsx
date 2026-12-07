import { redirect } from "next/navigation";
import { projectLink } from "../../../../features/projects/project-workspace-links";

export default async function ProjectPage({ params }: { params: Promise<{ projectId: string }> }) {
  redirect(projectLink((await params).projectId));
}

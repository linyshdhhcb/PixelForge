import { redirect } from "next/navigation";
import { projectLink } from "../../../project-workspace-links";

export default async function ProjectPage({ params }: { params: Promise<{ projectId: string }> }) {
  redirect(projectLink((await params).projectId));
}

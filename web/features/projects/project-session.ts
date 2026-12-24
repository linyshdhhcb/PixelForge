export type Project = { id: string; name: string };
export type ProjectSummary = Project & { sample?: "demo" | "example" | "recipe"; lastActivityAt: string; activeJobs?:number; assetCount: number; coverFileId: string | null };
export type JobRef = { projectId: string; statusUrl: string };
export const projectDraftKey = (id: string) => `pixelforge.project-draft.${id}`;
export const projectIdPattern = /^prj_[a-z0-9]+$/i;

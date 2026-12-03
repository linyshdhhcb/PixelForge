export type ProjectRoute = { Params: { projectId: string } };
export type AssetRoute = { Params: ProjectRoute["Params"] & { assetId: string } };
export type JobRoute = { Params: ProjectRoute["Params"] & { jobId: string } };
export type ExportRoute = { Params: ProjectRoute["Params"] & { exportId: string } };
export type MediaRoute = { Params: ProjectRoute["Params"] & { fileId: string }; Querystring: { variant?: string } };
export type AssetListRoute = ProjectRoute & { Querystring: { family?: string } };

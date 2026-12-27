import {RecipeSelection,RecipeImport,type DraftView,type RecipeInfo,type ImportResult} from "@/contracts/recipe-pack";
import { ScenePrepare,SceneCommit,type Prepared } from "@/contracts/godot-scene";
import { z } from "zod";
import {LocalStyleChange} from "../contracts/style-reference";
import { AssetPlanFields, AssetPlanInput, PlanSubmission } from "../contracts/asset-plan";
import { Id } from "../contracts/common";
import { LibrarySearch, RepairInput } from "../contracts/library";
import { RigBakeInput, RigSourceInput, type RigSourceView } from "../contracts/rig-import";
import type { LibraryDetailView, LibraryPageView, QualityReport, RepairPlanView } from "../contracts/library-view";
import type { createAssetPlan, readRun } from "../server/generation/planning/asset-harness";
import type { engineCapabilities } from "../server/generation/engines/registry";
import type { getProject, getStyleRevision } from "../server/catalog/catalog";
import type { ExportView } from "../server/export/exports";
import type { jobView } from "../server/services";

type Request = { path: string; body?: unknown; idempotencyKey?: string };
function tool<S extends z.ZodObject>(schema: S, description: string, request: (input: z.output<S>) => Request) {
  return { schema, description, request, parse: (value: unknown) => request(schema.parse(value)) };
}

const blank = z.strictObject({});
const job = z.strictObject({ jobId: Id });
const idempotencyKey = z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/);
const repair = RepairInput.extend({ jobId: Id });
const runPath = (id: string) => `/generation/asset-runs/${encodeURIComponent(id)}`;
const jobPath = (id: string) => `/jobs/${encodeURIComponent(id)}`;
const qa = ({ jobId }: { jobId: string }) => ({ path: `${runPath(jobId)}/qa` });
export const DownloadInput = z.strictObject({
  fileId: Id, format: z.enum(["png", "webp", "jpeg", "svg", "json", "gif", "aseprite", "glb", "vox", "voxel-zip"]).default("png"),
});

import { SceneRequest,type SceneSnapshot } from "@/contracts/scene-preview";
import { SetInput,ApplySet } from "@/contracts/revision-sets";
type RevisionSetStatus=ReturnType<typeof import("../server/project-workspace/sets/store").status>;
export const commands = {
  "starter.info":tool(blank,"Discover offline examples with workspace scope prj_local",()=>({path:"/starter"})),
  "starter.scene":tool(blank,"Read the installed demo scene for this project",()=>({path:"/recipes/scene"})),
  "recipe.view":tool(RecipeSelection,"Inspect an authorized offline pixel recipe",({revisionId})=>({path:"/recipes/view/"+encodeURIComponent(revisionId)})),
  "recipe.copy":tool(RecipeSelection,"Copy a recipe brief to a draft without generating",body=>({path:"/recipes/draft",body})),
  "recipe.download":tool(RecipeSelection,"Get the ZIP download URL for this recipe",({revisionId})=>({path:"/recipes/download/"+encodeURIComponent(revisionId)})),
  "recipe.import":tool(RecipeImport,"Import into a new project with workspace scope prj_local",body=>({path:"/recipe-import",body})),
  "scene.get": tool(SceneRequest,"Inspect a frozen read-only scene and its integrity",input=>({path:"/scene?"+new URLSearchParams(input)})),
  "set.submit": tool(z.strictObject({input:SetInput}),"Queue a revision set or edit a frozen set",({input})=>({path:"/revision-sets",body:input})),
  "set.status": tool(z.strictObject({id:Id.optional()}),"Inspect differences, progress and approved version",({id})=>({path:"/revision-sets"+(id?"/"+id:"")})),
  "set.apply": tool(ApplySet,"Switch a complete approved revision set atomically",body=>({path:"/revision-sets/apply",body})),
  "set.resume": tool(z.strictObject({id:Id}),"Retry an interrupted set from durable checkpoints",({id})=>({path:"/revision-sets/"+id+"/resume",body:{}})),
  "project.describe": tool(blank, "Describe the configured project and its style", () => ({ path: "" })),
  "project.style": tool(LocalStyleChange, "Append style rules or use an approved project revision as a local-only reference for future plans",body=>({path:"/style/references",body})),
  "capabilities.list": tool(blank, "List runtime-verified capabilities", () => ({ path: "/generation/capabilities" })),
  "asset.plan": tool(AssetPlanFields,
    "Create a plan for confirmation without generating assets", input => ({ path: "/generation/asset-plans", body: AssetPlanInput.parse(input) })),
  "asset.generate": tool(PlanSubmission.extend({ idempotencyKey }), "Queue confirmed asset variants",
    ({ idempotencyKey, ...body }) => ({ path: "/generation/asset-runs", body, idempotencyKey })),
  "asset.repair-plan": tool(repair, "Review the affected variants and repair budget",
    ({ jobId, ...body }) => ({ path: `${runPath(jobId)}/repair-plan`, body })),
  "asset.repair": tool(repair.extend({ idempotencyKey }), "Queue the confirmed repair of actionable quality findings",
    ({ jobId, idempotencyKey, ...body }) => ({ path: `${runPath(jobId)}/repairs`, body, idempotencyKey })),
  "job.get": tool(job, "Read a project job", ({ jobId }) => ({ path: jobPath(jobId) })),
  "job.events": tool(job.extend({ after: z.int().nonnegative().optional() }), "Read asset run events and outputs",
    ({ jobId, after }) => ({ path: `${runPath(jobId)}${after === undefined ? "" : `?after=${after}`}` })),
  "job.cancel": tool(job, "Request cancellation", ({ jobId }) => ({ path: `${jobPath(jobId)}/cancel`, body: {} })),
  "job.resume": tool(job.extend({ acknowledgePossibleCharge: z.boolean().default(false) }), "Retry or resume an eligible job",
    ({ jobId, acknowledgePossibleCharge }) => ({ path: `${jobPath(jobId)}/retry`, body: { acknowledgePossibleCharge } })),
  "asset.search": tool(LibrarySearch, "Search the project asset library", parsed => {
    const query = new URLSearchParams();
    for (const [name, value] of Object.entries(parsed)) if (value !== undefined) query.set(name, String(value));
    return { path: `/assets/search?${query}` };
  }),
  "asset.get": tool(z.strictObject({ assetId: Id }), "Read asset revisions and dependencies",
    ({ assetId }) => ({ path: `/assets/${encodeURIComponent(assetId)}` })),
  "asset.revisions": tool(z.strictObject({assetId:Id,revisionId:Id.optional()}),"Read verified candidate IDs, parent revisions and the current approved revision",
    ({assetId,revisionId})=>({path:`/assets/${encodeURIComponent(assetId)}/edit-history`+(revisionId?"?revisionId="+encodeURIComponent(revisionId):"")})),
  "asset.coverage": tool(job, "Check plan coverage for an execution", qa),
  "asset.validate": tool(job, "Revalidate run outputs and checksums", qa),
  "asset.download": tool(DownloadInput, "Download an approved image, GIF, Aseprite, JSON, VOX or GLB by file ID. Use voxel-zip with the GLB file ID for all six files.",
    ({ fileId, format }) => ({ path: `/media/${encodeURIComponent(fileId)}/download?format=${format}` })),
  "rig.sources": tool(blank, "List rigged models already imported in the current project", () => ({ path: "/rig-sources" })),
  "rig.inspect": tool(z.strictObject({ sourceId: Id }), "Read the joints, animations, and license of an imported rig source",
    ({ sourceId }) => ({ path: `/rig-sources/${encodeURIComponent(sourceId)}` })),
  "rig.bake": tool(RigBakeInput.extend({ idempotencyKey: idempotencyKey.optional() }), "Bake an imported model's animation into a pixel atlas",
    ({ idempotencyKey, ...body }) => ({ path: "/rig-bakes", body, idempotencyKey })),
  "scene.prepare": tool(ScenePrepare, "Verify a complete Godot scene without starting an export",body=>({path:"/exports/scene-preview",body})),
  "scene.export": tool(SceneCommit.extend({idempotencyKey}), "Export one verified scene as a Godot project",({idempotencyKey,...body})=>({path:"/exports/scene",body,idempotencyKey})),
  "export.create": tool(z.strictObject({ revisionIds: z.array(Id).min(1).max(24), idempotencyKey,
    profile: z.enum(["portable-v1", "godot-v1"]).default("portable-v1") }), "Queue an export of approved revisions",
    ({ idempotencyKey, ...body }) => ({ path: "/exports", body, idempotencyKey })),
  "export.get": tool(z.strictObject({ exportId: Id }), "Read export status, checksum and download location",
    ({ exportId }) => ({ path: `/exports/${encodeURIComponent(exportId)}` })),
} as const;

export type PixelForgeCommand = keyof typeof commands;
export type CommandInput<K extends PixelForgeCommand> = z.input<(typeof commands)[K]["schema"]>;
type JobResult = { job: ReturnType<typeof jobView> };
type RunStart = { jobId: string; statusUrl: string; created: boolean };

export interface CommandResults {
  "starter.info":{demo:{projectId:string;counts:Record<string,number>}|null;imports:boolean};
  "starter.scene":{snapshot:SceneSnapshot};
  "recipe.view":RecipeInfo;
  "recipe.copy":DraftView;
  "recipe.download":{downloadUrl:string;mime:string|null;requiresApiToken:boolean};
  "recipe.import":ImportResult;
  "scene.get": {enabled:boolean;snapshot:SceneSnapshot};
  "set.submit": RevisionSetStatus;
  "set.status": RevisionSetStatus;
  "set.apply": RevisionSetStatus;
  "set.resume": RevisionSetStatus;
  "project.describe": { project: ReturnType<typeof getProject>; style: ReturnType<typeof getStyleRevision> | null };
  "project.style": {style:ReturnType<typeof getStyleRevision>};
  "capabilities.list": { engines: ReturnType<typeof engineCapabilities> };
  "asset.plan": Awaited<ReturnType<typeof createAssetPlan>>;
  "asset.generate": RunStart;
  "asset.repair-plan": RepairPlanView;
  "asset.repair": RunStart;
  "job.get": JobResult;
  "job.events": ReturnType<typeof readRun>;
  "job.cancel": JobResult;
  "job.resume": JobResult;
  "asset.search": LibraryPageView;
  "asset.get": LibraryDetailView;
  "asset.revisions": ReturnType<typeof import("../server/project-workspace/revision-chain").conversationHistory>;
  "asset.coverage": QualityReport;
  "asset.validate": QualityReport;
  "asset.download": { downloadUrl: string; mime: string | null; requiresApiToken: boolean };
  "rig.sources": { sources: RigSourceView[] };
  "rig.inspect": { source: RigSourceView };
  "rig.bake": RunStart;
  "scene.prepare": Prepared;
  "scene.export": {export:ExportView;created:boolean};
  "export.create": { export: ExportView; created: boolean };
  "export.get": { export: ExportView; downloadUrl: string | null };
}

export const projectScope = z.string().regex(/^prj_[a-zA-Z0-9]+$/).max(128);

export class PixelForgeClientError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details?: unknown) {
    super(message);
    this.name = "PixelForgeClientError";
  }
}

export class PixelForgeClient {
  readonly origin: string;
  readonly projectId: string;
  private readonly projectRoute: string;
  private readonly token: string | undefined;

  constructor(projectId: string, origin = "http://127.0.0.1:3000", token = globalThis.process?.env.PIXELFORGE_LOCAL_ACCESS_TOKEN) {
    const url = new URL(origin);
    if (!["http:", "https:"].includes(url.protocol) || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
        url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
      throw new TypeError("PixelForge clients require a loopback API origin");
    }
    this.origin = url.origin;
    this.projectId = projectScope.parse(projectId);
    this.projectRoute = `/api/v1/projects/${encodeURIComponent(this.projectId)}`;
    this.token = token;
  }

  async invoke<K extends PixelForgeCommand>(name: K, input: CommandInput<K>, signal?: AbortSignal): Promise<CommandResults[K]> {
    return await this.invokeCommand(name, input, signal) as CommandResults[K];
  }

  async invokeCommand(name: PixelForgeCommand, input: unknown, signal?: AbortSignal): Promise<unknown> {
    const request = commands[name].parse(input);
    if (name === "asset.download" || name === "recipe.download") {
      const response = await this.send(request, signal, "HEAD");
      return { downloadUrl: response.url, mime: response.headers.get("content-type"), requiresApiToken: Boolean(this.token) };
    }
    const data: unknown = await (await this.send(request, signal)).json();
    if (name === "export.get") {
      const item = data as { export: { state: string } };
      return { ...item, downloadUrl: item.export.state === "ready" ? `${this.origin}${this.projectRoute}${request.path}/download` : null };
    }
    return data;
  }

  image(input: CommandInput<"asset.download">, signal?: AbortSignal): Promise<Response> {
    return this.send(commands["asset.download"].parse(input), signal);
  }

  async uploadRig(file: Uint8Array<ArrayBuffer>, metadata: z.input<typeof RigSourceInput>, signal?: AbortSignal) {
    const query = new URLSearchParams(RigSourceInput.parse(metadata));
    const response = await fetch(`${this.origin}${this.projectRoute}/rig-sources?${query}`, {
      method: "POST", body: file, signal, redirect: "error",
      headers: { "content-type": "application/octet-stream", ...(this.token ? { authorization: `Bearer ${this.token}` } : {}) },
    });
    return (await (await this.checkResponse(response)).json()) as { source: RigSourceView; created: boolean };
  }

  private async send({ path, body, idempotencyKey }: Request, signal?: AbortSignal, method = body === undefined ? "GET" : "POST"): Promise<Response> {
    const response = await fetch(`${this.origin}${this.projectRoute}${path}`, {
      method, redirect: "error",
      headers: { "accept-language": "en", ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
        ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body), signal,
    });
    return this.checkResponse(response);
  }

  private async checkResponse(response: Response) {
    if (!response.ok) {
      const fault = await response.json().catch(() => null) as { code?: string; message?: string; details?: unknown } | null;
      throw new PixelForgeClientError(response.status, fault?.code ?? "request_failed",
        fault?.message ?? `PixelForge request failed (${response.status})`, fault?.details);
    }
    return response;
  }
}

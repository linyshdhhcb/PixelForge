import { z } from "zod";
import { ProjectAssetIntent, PlanBrief, PlanSubmission } from "../contracts/asset-plan";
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
  fileId: Id, format: z.enum(["png", "webp", "jpeg", "svg", "json", "gif", "aseprite"]).default("png"),
});

export const commands = {
  "project.describe": tool(blank, "Describe the configured project and its style", () => ({ path: "" })),
  "capabilities.list": tool(blank, "List runtime-verified capabilities", () => ({ path: "/generation/capabilities" })),
  "asset.plan": tool(PlanBrief.extend({ intent: ProjectAssetIntent.optional() }),
    "Create a plan for confirmation without generating assets", body => ({ path: "/generation/asset-plans", body })),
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
  "asset.coverage": tool(job, "Check plan coverage for an execution", qa),
  "asset.validate": tool(job, "Revalidate run outputs and checksums", qa),
  "asset.download": tool(DownloadInput, "Get an approved image, animated GIF, editable Aseprite source or JSON download by file ID and format",
    ({ fileId, format }) => ({ path: `/media/${encodeURIComponent(fileId)}/download?format=${format}` })),
  "rig.sources": tool(blank, "List rigged models already imported in the current project", () => ({ path: "/rig-sources" })),
  "rig.inspect": tool(z.strictObject({ sourceId: Id }), "Read the joints, animations, and license of an imported rig source",
    ({ sourceId }) => ({ path: `/rig-sources/${encodeURIComponent(sourceId)}` })),
  "rig.bake": tool(RigBakeInput.extend({ idempotencyKey: idempotencyKey.optional() }), "Bake an imported model's animation into a pixel atlas",
    ({ idempotencyKey, ...body }) => ({ path: "/rig-bakes", body, idempotencyKey })),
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
  "project.describe": { project: ReturnType<typeof getProject>; style: ReturnType<typeof getStyleRevision> | null };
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
  "asset.coverage": QualityReport;
  "asset.validate": QualityReport;
  "asset.download": { downloadUrl: string; mime: string | null; requiresApiToken: boolean };
  "rig.sources": { sources: RigSourceView[] };
  "rig.inspect": { source: RigSourceView };
  "rig.bake": RunStart;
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
    if (name === "asset.download") {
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

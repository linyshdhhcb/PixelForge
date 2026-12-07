import { registerProjectBytes } from "../catalog/project-removal";
import { z } from "zod";
import { Id } from "@/contracts/common";
import { RigBakeInput, RigSourceInput, type RigBakeResult, type RigSourceView } from "@/contracts/rig-import";
import { canonicalDigest } from "@/domain/canonical-json";
import { getProject } from "../catalog/projects";
import { getUpload, insertUpload, listUploads, markUploadReady, type UploadView } from "../catalog/uploads";
import { DomainFailure } from "../errors";
import { recordGeneratedProp } from "../generation/execution/publish-artifact";
import { publishRiggedMotion } from "../generation/execution/publish-rigged-motion";
import type { HandlerContext } from "../jobs/context";
import type { Studio } from "../studio";
import { parseJson, slugify } from "../util";
import { bakeRig, RIG_BAKER } from "./bake";
import { loadRigSource, rigIssue } from "./model";

const kind = "gltf-rig/1";
const JobRequest = RigBakeInput.extend({ type: z.literal(kind), sourceSha256: z.string().length(64), styleRevisionId: Id, baker: z.string() });
type SourceMeta = Omit<RigSourceView, "id" | "name" | "sha256"> & { type: typeof kind };

function sourceView(upload: UploadView): RigSourceView {
  const meta = upload.metadata as SourceMeta | null;
  if (upload.status !== "ready" || meta?.type !== kind) throw new DomainFailure("not_found", "Rig source not found in the project");
  const { type: _type, ...source } = meta;
  return { ...source, id: upload.id, name: upload.originalName, sha256: upload.sha256 };
}

export function readRigSource(studio: Studio, projectId: string, sourceId: string) {
  return sourceView(getUpload(studio.db, projectId, sourceId));
}

export function listRigSources(studio: Studio, projectId: string) {
  getProject(studio.db, projectId);
  return listUploads(studio.db, projectId).filter(upload => upload.status === "ready" && upload.metadata?.type === kind).map(sourceView);
}

export async function addRigSource(studio: Studio, projectId: string, input: z.infer<typeof RigSourceInput>, bytes: Uint8Array) {
  getProject(studio.db, projectId);
  const { format, joints, triangles, animations } = await loadRigSource(bytes);
  if (!input.name.toLowerCase().endsWith(`.${format}`)) throw rigIssue("extension_mismatch");
  return registerProjectBytes(studio, projectId, bytes, blob => {
    const prior = listRigSources(studio, projectId).find(item =>
      item.sha256 === blob.sha256 && item.name === input.name && item.license === input.license && item.credit === input.credit);
    if (prior) return { source: prior, created: false };
    const metadata: SourceMeta = { type: kind, format, jointCount: joints.length, triangles, animations,
      license: input.license, credit: input.credit };
    const upload = insertUpload(studio.db, studio.clock, { projectId, originalName: input.name, expiresAt: null,
      blob: { sha256: blob.sha256, bytes: blob.bytes, mime: "application/octet-stream", modality: "data", metadata: {} } });
    markUploadReady(studio.db, studio.clock, upload.id, null, metadata);
    return { source: readRigSource(studio, projectId, upload.id), created: true };
  });
}

export function scheduleRigBake(studio: Studio, projectId: string, options: RigBakeInput, key?: string) {
  const source = readRigSource(studio, projectId, options.sourceId);
  const project = getProject(studio.db, projectId);
  if (!source.animations[options.animation]?.available) throw rigIssue("animation_unavailable");
  if (!project.activeStyleRevisionId) throw rigIssue("style_required");
  const request = { ...options, type: kind, sourceSha256: source.sha256, styleRevisionId: project.activeStyleRevisionId, baker: RIG_BAKER };
  const { job, created } = studio.queue.enqueue({ projectId, kind: "ingest", request, idempotencyKey: key ?? `rig:${canonicalDigest(request)}` });
  return { jobId: job.id, statusUrl: `/api/v1/projects/${projectId}/jobs/${job.id}`, created };
}

export async function runRigBake(ctx: HandlerContext) {
  const parsed = JobRequest.safeParse(parseJson(ctx.job.request_json));
  if (!parsed.success) throw rigIssue("invalid_bake_request");
  const request = parsed.data;
  const source = readRigSource(ctx, ctx.job.project_id, request.sourceId);
  if (source.sha256 !== request.sourceSha256 || request.baker !== RIG_BAKER) throw rigIssue("source_version_changed");
  if (!await ctx.blobs.verify(source.sha256)) throw new DomainFailure("storage_failed", "The rig source checksum does not match");
  ctx.queue.setStage(ctx.attempt, "process");
  const image = await bakeRig(await ctx.blobs.read(source.sha256), source, request, ctx.checkpoint);
  const rig = image.riggedMotion!;
  const title = `${rig.name} · ${source.animations[request.animation]!.name} · ${request.direction}`.slice(0, 120);
  const fileStem = `pixelforge-${slugify(rig.name).slice(0, 45)}-${source.sha256.slice(0, 8)}-${request.animation + 1}-${request.direction.toLowerCase()}`;
  const metadata = await ctx.blobs.putBytes(new TextEncoder().encode(JSON.stringify({
    version: 1, imageFile: `${fileStem}.png`,
    preview: image.preview, motion: rig.motion, ...image.metadata,
  })));
  const [atlas, base] = await Promise.all([ctx.blobs.putBytes(image.png), ctx.blobs.putBytes(rig.base.png)]);
  ctx.checkpoint();
  ctx.queue.setStage(ctx.attempt, "publish");
  ctx.queue.succeed(ctx.attempt, (): RigBakeResult => {
    const provenance = { sourceId: source.id, sourceSha256: source.sha256, engineVersion: RIG_BAKER,
      license: { status: "declared", name: source.license, credit: source.credit }, spec: { profile: "character", form: "clip" } };
    const { payload, ...links } = publishRiggedMotion(ctx, request.styleRevisionId, rig, base, image.catalog!.payload, "import", provenance);
    image.catalog!.payload = payload;
    const output = recordGeneratedProp(ctx, { origin: "import", name: title, kind: "clip", itemKey: "imported-rig",
      size: request.size, styleRevisionId: request.styleRevisionId, image, provenance, result: {} }, atlas, metadata);
    return { sourceId: source.id, animation: request.animation, fileStem, output, links };
  });
}

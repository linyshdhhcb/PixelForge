import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { AssetFamily, Id } from "@/contracts";
import { CatalogSearch, LibrarySearch } from "@/contracts/library";
import {
  createAsset, listAssets, listRevisions, revisionDependencies, resolveMedia, reviewRevision,
} from "../../catalog/catalog";
import { assertDeliverableFile, displayRevision, libraryAsset, RevisionTag, searchLibrary, setAssetTag } from "../../catalog/library";
import { vectorSource, downloadMime, encodeImage, exportAnimationGif, MediaDownload } from "../../export/image";
import { sendVoxelFile } from "../../export/voxel-package";
import { addObservationFields, measure, observe } from "../../observability";
import { HttpError, readJson } from "../../http";
import { previewReference } from "../../project-workspace/reference-preview";
import { localSettingsOnly } from "../../runtime-settings";
import { CreateAssetInput } from "../../services";
import type { Studio } from "../../studio";
import type { AssetListRoute, AssetRoute, MediaRoute, ProjectRoute } from "./types";
import { snapshotReader } from "../snapshot-reader";
import { registerReferenceDerivation } from "./reference-derivation";
import { registerReferenceVoxel } from "./reference-voxel";

const ReviewBody = z.strictObject({
  revisionId: Id,
  decision: z.enum(["approve", "reject", "promote"]),
  reason: z.string().trim().max(1000).nullable().default(null),
  expectedActiveRevisionId: Id.nullable(),
});

const TagBody = z.strictObject({ tag: RevisionTag, enabled: z.boolean() });
const ReferencePreviewBody = z.strictObject({ revisionId: Id });

export function registerAssetRoutes(app: FastifyInstance, studio: Studio): void {
  registerReferenceDerivation(app, studio);
  registerReferenceVoxel(app, studio);
  const project = "/api/v1/projects/:projectId";
  const asset = `${project}/assets/:assetId`;
  const search = snapshotReader(studio, (projectId: string | null, filter: z.infer<typeof LibrarySearch>,
    existingOnly: boolean, groupSkills: boolean) => searchLibrary(studio.db, projectId, filter, existingOnly, groupSkills), 8);

  app.get("/api/v1/assets/search", ({ query }) => {
    const filter = CatalogSearch.safeParse(query);
    if (!filter.success) throw new HttpError(400, "invalid_asset_search", "Invalid library filters");
    const { projectId, groupSkills, ...criteria } = filter.data;
    if (projectId) addObservationFields({ projectId });
    return measure("library.search", () => search(projectId ?? null, criteria, true, groupSkills === "1"),
      "api", { scoped: Boolean(projectId), groupSkills: groupSkills === "1" });
  });

  app.get<AssetListRoute>(`${project}/assets`, ({ params, query }) => {
    const family = AssetFamily.safeParse(query.family);
    return { assets: listAssets(studio.db, params.projectId, family.success ? { family: family.data } : {}) };
  });
  app.get<ProjectRoute>(`${project}/assets/search`, ({ params, query }) => {
    const filter = LibrarySearch.safeParse(query);
    if (!filter.success) throw new HttpError(400, "invalid_asset_search", "Invalid library filters");
    return search(params.projectId, filter.data, false, false);
  });
  app.post<ProjectRoute>(`${project}/assets`, (req, reply) => {
    const body = readJson(req, CreateAssetInput);
    return reply.code(201).send({
      asset: createAsset(studio.db, studio.clock, { projectId: req.params.projectId, ...body }),
    });
  });
  app.get<AssetRoute>(asset, ({ params: { projectId, assetId } }) => libraryAsset(studio, projectId, assetId));
  app.post<AssetRoute>(`${asset}/reference-preview`, (req, reply) => measure("reference.preview", () => {
    localSettingsOnly(req.headers["x-pixelforge-public-proxy"] === "1");
    const { revisionId } = readJson(req, ReferencePreviewBody);
    reply.header("cache-control", "private, no-store");
    return previewReference(studio, req.params.projectId, req.params.assetId, revisionId);
  }, "api"));
  app.post<AssetRoute>(`${asset}/tags`, (req) => {
    const { tag, enabled } = readJson(req, TagBody);
    return setAssetTag(studio, req.params.projectId, req.params.assetId, tag, enabled);
  });
  app.get<AssetRoute>(`${asset}/revisions`, ({ params: { projectId, assetId } }) => ({
    revisions: listRevisions(studio.db, projectId, assetId).map(displayRevision),
  }));
  app.get<{ Params: { projectId: string; revisionId: string } }>(
    `${project}/revisions/:revisionId/dependencies`, ({ params: { projectId, revisionId } }) =>
      measure("revision.dependencies", () => ({ dependencies: revisionDependencies(studio.db, projectId, revisionId) }), "api"));
  app.post<AssetRoute>(`${asset}/reviews`, (req) => {
    const body = readJson(req, ReviewBody);
    const review = reviewRevision(studio.db, studio.clock, { ...req.params, ...body });
    return { ...review, revision: displayRevision(review.revision) };
  });

  app.get<MediaRoute>(`${project}/media/:fileId`, (req, reply) => {
    const variant = req.query.variant === "original" ? "original" : "default";
    const media = resolveMedia(studio.db, req.params.projectId, req.params.fileId, variant);
    if (media.voxelRevisionId)
      return sendVoxelFile(studio, req, reply, req.params.projectId, req.params.fileId, media.voxelRevisionId);
    if (media.sourceExtension === "aseprite" || media.mime === downloadMime.glb) {
      throw new HttpError(415, "unsupported_media", "Use the editable source file download endpoint.");
    }
    const etag = `"${media.sha256}"`;
    reply.headers({
      etag,
      "cache-control": "private, max-age=31536000, immutable",
      "content-type": media.mime,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'",
    });
    if (req.headers["if-none-match"] === etag) return reply.code(304).send();
    return reply.send(studio.blobs.stream(media.sha256));
  });

  app.get<MediaRoute>(`${project}/media/:fileId/download`, async (req, reply) => {
    const query = MediaDownload.safeParse(req.query);
    if (!query.success) throw new HttpError(400, "invalid_image_format", "Invalid image export options");
    const { format, name, background } = query.data;
    const media = resolveMedia(studio.db, req.params.projectId, req.params.fileId, "default");
    if (media.voxelRevisionId)
      return sendVoxelFile(studio, req, reply, req.params.projectId, req.params.fileId, media.voxelRevisionId, query.data);
    if (format === "glb" || format === "vox" || format === "voxel-zip")
      throw new HttpError(415, "unsupported_media", "A registered voxel file is required.");
    assertDeliverableFile(studio.db, req.params.projectId, req.params.fileId, query.data.candidate);
    const expected = format === "aseprite" ? downloadMime.aseprite : format === "json" ? downloadMime.json : downloadMime.png;
    if (media.mime !== expected || (format === "aseprite" && media.sourceExtension !== "aseprite")) {
      throw new HttpError(415, format === "json" || format === "aseprite" ? "unsupported_media" : "unsupported_image",
      `Download requires a ${expected} source`);
    }
    if (!await studio.blobs.exists(media.sha256)) throw new HttpError(404, "not_found", "The asset file is missing from storage");
    if (!await studio.blobs.verify(media.sha256)) throw new HttpError(422, "invalid_file_checksum", "Run quality checks and repair this file before downloading");
    const data = format === "png" || format === "json" || format === "aseprite" ? studio.blobs.stream(media.sha256)
      : format === "gif" ? await exportAnimationGif(studio, req.params.projectId, req.params.fileId, media.sha256)
        : (format==="svg"?await vectorSource(studio,req.params.projectId,req.params.fileId):undefined) ?? await encodeImage(studio.blobs.pathFor(media.sha256), format, background);
    observe("asset.download", { fileId: req.params.fileId, format, sha256: media.sha256, outcome: "ok",
      outputBytes: ArrayBuffer.isView(data) ? data.byteLength : media.bytes });
    const extension = format === "json" ? media.sourceExtension ?? "json" : format === "jpeg" ? "jpg" : format;
    return reply.headers({
      "content-type": downloadMime[format],
      "content-disposition": `attachment; filename="${query.data.candidate ? "candidate-" : ""}${name}.${extension}"`,
      "content-security-policy": "default-src 'none'",
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
    }).send(data);
  });
}

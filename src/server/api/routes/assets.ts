import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { AssetFamily, Id } from "@/contracts";
import {
  assetLineage, createAsset, getAsset, listAssets, listRevisions, resolveMedia, reviewRevision,
} from "../../catalog/catalog";
import { encodeImage, imageMime, ImageDownload } from "../../export/image";
import { HttpError, readJson } from "../../http";
import { CreateAssetInput } from "../../services";
import type { Studio } from "../../studio";
import type { AssetListRoute, AssetRoute, MediaRoute, ProjectRoute } from "./types";

const ReviewBody = z.strictObject({
  revisionId: Id,
  decision: z.enum(["approve", "reject", "promote"]),
  reason: z.string().trim().max(1000).nullable().default(null),
  expectedActiveRevisionId: Id.nullable(),
});

export function registerAssetRoutes(app: FastifyInstance, studio: Studio): void {
  const project = "/api/v1/projects/:projectId";
  const asset = `${project}/assets/:assetId`;

  app.get<AssetListRoute>(`${project}/assets`, ({ params, query }) => {
    const family = AssetFamily.safeParse(query.family);
    return { assets: listAssets(studio.db, params.projectId, family.success ? { family: family.data } : {}) };
  });
  app.post<ProjectRoute>(`${project}/assets`, (req, reply) => {
    const body = readJson(req, CreateAssetInput);
    return reply.code(201).send({
      asset: createAsset(studio.db, studio.clock, { projectId: req.params.projectId, ...body }),
    });
  });
  app.get<AssetRoute>(asset, ({ params: { projectId, assetId } }) => ({
    asset: getAsset(studio.db, projectId, assetId),
    revisions: listRevisions(studio.db, projectId, assetId),
    lineage: assetLineage(studio.db, projectId, assetId),
  }));
  app.get<AssetRoute>(`${asset}/revisions`, ({ params: { projectId, assetId } }) => ({
    revisions: listRevisions(studio.db, projectId, assetId),
  }));
  app.post<AssetRoute>(`${asset}/reviews`, (req) => {
    const body = readJson(req, ReviewBody);
    return reviewRevision(studio.db, studio.clock, { ...req.params, ...body });
  });

  app.get<MediaRoute>(`${project}/media/:fileId`, (req, reply) => {
    const variant = req.query.variant === "original" ? "original" : "default";
    const media = resolveMedia(studio.db, req.params.projectId, req.params.fileId, variant);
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
    const query = ImageDownload.safeParse(req.query);
    if (!query.success) throw new HttpError(400, "invalid_image_format", "Invalid image export options");
    const { format, name, background } = query.data;
    const media = resolveMedia(studio.db, req.params.projectId, req.params.fileId, "default");
    if (media.mime !== "image/png") throw new HttpError(415, "unsupported_image", "Image export requires a PNG source");
    const data = format === "png" ? studio.blobs.stream(media.sha256)
      : await encodeImage(studio.blobs.pathFor(media.sha256), format, background);
    return reply.headers({
      "content-type": imageMime[format],
      "content-disposition": `attachment; filename="${name}.${format === "jpeg" ? "jpg" : format}"`,
      "content-security-policy": "default-src 'none'",
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
    }).send(data);
  });
}

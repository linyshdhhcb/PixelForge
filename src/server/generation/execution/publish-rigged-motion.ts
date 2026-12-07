import type { MotionPayload } from "@/contracts/motion";
import { ClipPayload } from "@/contracts/sprites";
import { canonicalDigest } from "@/domain/canonical-json";
import { createAsset, getAsset, publishRevision, reviewRevision } from "../../catalog/catalog";
import type { PublishFile } from "../../catalog/assets";
import type { HandlerContext } from "../../jobs/context";
import type { StoredBlob } from "../../storage/blob-store";
import type { Graphic } from "../engines/pixelbolt/pixelbolt";

export type RiggedMotion = NonNullable<Graphic["riggedMotion"]>;

export function publishRiggedMotion(ctx: HandlerContext, styleRevisionId: string, motion: RiggedMotion, blob: StoredBlob,
  clip: unknown, origin: "generation" | "import" = "generation", provenance: Record<string, unknown> = {}) {
  const { db, clock, job } = ctx;
  const projectId = job.project_id;
  const width = Math.max(...motion.base.payload.views.map(view => view.rect[0] + view.rect[2]));
  const height = Math.max(...motion.base.payload.views.map(view => view.rect[1] + view.rect[3]));
  const source = canonicalDigest({ character: motion.source, styleRevisionId });

  function publish(kind: "base" | "rig" | "motion", component: string, label: string, payload: unknown, files: PublishFile[] = []) {
    const prior = db.get<{ assetId: string; id: string; payloadDigest: string; fileHash: string | null }>(`
      SELECT a.id AS assetId, r.id, r.payload_digest AS payloadDigest,
        (SELECT blob_sha256 FROM revision_files WHERE revision_id = r.id AND file_key = 'reference') AS fileHash
      FROM assets a JOIN asset_revisions r ON r.id = a.approved_revision_id
      WHERE a.project_id = :project AND a.family = 'character' AND a.kind = :kind AND a.archived_at IS NULL
        AND json_extract(r.technical_report_json, '$.rigComponent') = :component`, { project: projectId, kind, component });
    if (prior && prior.payloadDigest === canonicalDigest(payload) && prior.fileHash === (files[0]?.blob.sha256 ?? null)) return prior.id;
    const asset = prior ? getAsset(db, projectId, prior.assetId)
      : createAsset(db, clock, { projectId, family: "character", kind, name: label.slice(0, 120) });
    const revision = publishRevision(db, clock, { projectId, assetId: asset.id, styleRevisionId,
      origin, jobAttemptId: ctx.attempt.id, payload, files, technicalReport: { ...provenance, rigComponent: component, source } });
    reviewRevision(db, clock, { projectId, assetId: asset.id, revisionId: revision.id,
      decision: "approve", expectedActiveRevisionId: asset.approvedRevisionId, reason: null });
    return revision.id;
  }

  const baseRevisionId = publish("base", source, `${motion.name} · Base`, motion.base.payload, [{
    fileKey: "reference", role: "normalized", idx: 0,
    blob: { sha256: blob.sha256, bytes: blob.bytes, mime: "image/png", modality: "raster", metadata: { width, height } },
  }]);
  const rigRevisionId = publish("rig", source, `${motion.name} · Rig`, { ...motion.rig, baseRevisionId });
  const { direction, action } = motion.motion;
  const payload: MotionPayload = {
    ...motion.motion, jointSocketMap: (motion.jointSockets ?? [{ jointId: "hand", socketId: "main_hand" }])
      .map(socket => ({ ...socket, rigRevisionId })),
  };
  const motionRevisionId = publish("motion", `${source}:${direction}:${action}`, `${motion.name} · ${direction} ${action}`, payload);
  return { payload: { ...ClipPayload.parse(clip), rigRevisionId, motionRevisionId }, baseRevisionId, rigRevisionId, motionRevisionId };
}

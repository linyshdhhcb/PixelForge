import { writeZip, type ZipInput } from "@/lib/zip";
import { getRevision } from "../catalog/assets";
import { isVoxelRevision } from "../catalog/library";
import { manifest, row } from "../project-workspace/sets/store";
import { read } from "../project-workspace/sets/world";
import { invariant, inventory } from "../project-workspace/sets/graph";
import { observe } from "../observability";
import type { Studio } from "../studio";

export async function downloadSet(studio: Studio, p: string, id: string) {
  const { db } = studio,
    m = manifest(row(db, p, id));
  invariant(
    db.get("SELECT 1 FROM revision_set_actions WHERE project_id=:p AND active_id=:id", { p, id }),
    "unadopted_set",
  );
  invariant(
    inventory(
      db,
      p,
      m.entries.map((e) => e.id),
    ).source === m.source,
    "stale_package",
  );
  const files: ZipInput[] = [],
    payloads: Record<string, unknown> = {};
  invariant(
    m.entries.reduce((n, e) => n + e.files.reduce((s, f) => s + f.bytes, 0), 0) <= 256 * 1024 * 1024,
    "package_too_large",
  );
  for (const e of m.entries) {
    const rev = getRevision(db, p, e.id);
    invariant(!isVoxelRevision(rev), "voxel_target_unsupported");
    invariant(rev.status === "approved", "unapproved_entry");
    payloads[e.id] = rev.payload;
    for (const f of e.files)
      files.push({
        path: e.id + "/" + f.id + (f.mime === "image/png" ? ".png" : f.mime === "application/json" ? ".json" : ".bin"),
        bytes: await read(studio, rev, f.fileKey),
        compress: f.mime === "application/json",
      });
  }
  files.push({
    path: "manifest.json",
    bytes: new TextEncoder().encode(JSON.stringify({ version: "revision-set/1", id, ...m, payloads })),
    compress: true,
  });
  const bytes = writeZip(files);
  observe("set.downloaded", { batchId: id, projectId: p, slots: m.visible, outputBytes: bytes.byteLength });
  return bytes;
}

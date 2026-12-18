import type { SlotOutput } from "@/contracts/asset-plan";
import type { WorkerDeps } from "../../jobs/context";
import { getRevision } from "../../catalog/assets";
import { manifest, row } from "./store";
import { read } from "./world";
import { invariant, type Entry } from "./graph";
export async function previews(studio: WorkerDeps, p: string, id: string) {
  const r = row(studio.db, p, id),
    m = manifest(r),
    base = r.base_id ? manifest(row(studio.db, p, r.base_id)) : null;
  async function item(e: Entry): Promise<SlotOutput> {
    const rev = getRevision(studio.db, p, e.id);
    const png = rev.files.find((f) => f.fileKey === "prop") ?? rev.files.find((f) => f.mime === "image/png");
    invariant(png, "no_preview");
    let preview: SlotOutput["preview"];
    if (rev.files.some((f) => f.fileKey === "metadata")) {
      const json = await read(studio, rev, "metadata");
      preview = JSON.parse(new TextDecoder().decode(json)).preview;
      if (preview?.kind === "layers") preview = undefined;
    }
    const { width, height } = png.metadata as { width: number; height: number };
    return {
      fileId: png.id,
      assetId: rev.assetId,
      revisionId: e.id,
      width,
      height,
      sha256: png.sha256,
      bytes: png.bytes,
      preview,
      title: e.name,
    };
  }
  const list = [];
  for (const [i, e] of m.entries.slice(0, m.visible).entries()) {
    const before = base?.entries[i];
    const change = m.plan[i];
    list.push({
      slot: e.slot,
      method: change?.method ?? "original",
      reason: change?.reason ?? "original",
      output: await item(e),
      previous: before && before.id !== e.id ? await item(before) : undefined,
    });
  }
  return list;
}

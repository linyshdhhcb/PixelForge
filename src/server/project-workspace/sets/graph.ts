import { canonicalDigest } from "@/domain/canonical-json";
import type { Db } from "../../db/connection";
import { DomainFailure } from "../../errors";
import { getAsset, getRevision } from "../../catalog/assets";
import type { AssetSpec } from "@/contracts/asset-plan";

export function invariant(value: unknown, reason: string): asserts value {
  if (!value) throw new DomainFailure("validation_failed", "Cannot verify this revision set.", { reason });
}
export function conflict(): never {
  throw new DomainFailure(
    "revision_conflict",
    "The delivery changed. Refresh the differences before applying this set.",
  );
}
export type Edge = { from: string; to: string; role: string; runtime: number };
function classify(e: Edge) {
  if ((e.role === "production-input" && !e.runtime) || (e.role === "reference" && !e.runtime)) return "reference";
  if (e.role === "palette") return "palette";
  if (e.role === "package") return "package";
  if (["terrain", "object", "tileset", "map-object", "structure"].includes(e.role) && e.runtime) return "structure";
  throw new DomainFailure("coverage_incomplete", "Unclassified dependency. Review its impact before rebuilding.", {
    reason: "unknown_dependency",
  });
}
// Walk only the selected project closure, including read-only ancestry. Kahn avoids recursion limits.
export function closure(roots: string[], edges: Edge[]) {
  const by = new Map<string, Edge[]>(),
    incoming = new Map<string, string[]>(),
    counts = new Map<string, number>();
  for (const e of edges) {
    if (!by.has(e.from)) by.set(e.from, []);
    by.get(e.from)!.push(e);
  }
  const pending = [...roots],
    links = [];
  for (let i = 0; i < pending.length; i++) {
    const id = pending[i]!;
    if (counts.has(id)) continue;
    const deps = by.get(id) ?? [];
    counts.set(id, deps.length);
    for (const e of deps) {
      links.push({ ...e, type: classify(e) });
      pending.push(e.to);
      if (!incoming.has(e.to)) incoming.set(e.to, []);
      incoming.get(e.to)!.push(id);
    }
  }
  const order = [...counts].filter(([, n]) => !n).map(([id]) => id);
  for (let i = 0; i < order.length; i++)
    for (const next of incoming.get(order[i]!) ?? []) {
      const n = counts.get(next)! - 1;
      counts.set(next, n);
      if (n === 0) order.push(next);
    }
  invariant(order.length === counts.size, "cyclic_set");
  return { links, order };
}
export function graph(db: Db, project: string, ids: string[]) {
  return closure(
    ids,
    db.all<Edge>(
      'SELECT from_revision_id AS "from",to_revision_id AS "to",role,runtime FROM revision_edges WHERE project_id=:p ORDER BY from_revision_id,role,ordinal,to_revision_id',
      { p: project },
    ),
  );
}
export type Report = {
  spec: AssetSpec;
  recipe: unknown;
  slotId: string;
  qa?: Record<string, unknown>;
  engineVersion?: string;
};
export function describe(db: Db, p: string, id: string) {
  const r = getRevision(db, p, id),
    a = getAsset(db, p, r.assetId),
    t = r.technicalReport as Partial<Report> | null;
  invariant(!a.archivedAt && r.files.length, "invalid_set_asset");
  const spec = t?.spec;
  const files = r.files
    .map(({ id, sha256, bytes, mime, fileKey, role }) => ({ id, sha256, bytes, mime, fileKey, role }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const subset = {
    colors: spec?.palette ?? null,
    guide: spec?.styleGuide ?? null,
    size: spec?.size ?? null,
    engine: t?.engineVersion ?? null,
  };
  return {
    assetId: a.id,
    id,
    slot: t?.slotId ?? a.id,
    name: a.name,
    style: r.styleRevisionId,
    styleKey: canonicalDigest(subset),
    payload: r.payloadDigest,
    files,
  };
}
export type Entry = ReturnType<typeof describe>;
export function inventory(db: Db, p: string, ids: string[]) {
  const g = graph(db, p, ids);
  const nodes = g.order.map((id) => describe(db, p, id));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const entries = ids.map((id) => byId.get(id)!);
  invariant(new Set(entries.map((e) => e.assetId)).size === ids.length, "duplicate_asset");
  invariant(new Set(entries.map((e) => e.slot)).size === ids.length, "ambiguous_variant");
  return { entries, links: g.links, source: canonicalDigest({ nodes, links: g.links, ids }) };
}

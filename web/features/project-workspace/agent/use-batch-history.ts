import { useEffect, useState } from "react";
import { api } from "../../../shared/api-client";
import type { WorkspaceSummary } from "../types";

type History = {
  key: string;
  snapshots: Map<string, WorkspaceSummary>;
  prompts: Map<string, string>;
  failed: boolean;
};

// Keep the live batch authoritative for progress, edits and delivery. Older
// outputs are navigation targets only, never inputs to this batch's actions.
export function useBatchHistory(base: string, summary: WorkspaceSummary | null, scoped: boolean) {
  const active = summary?.batch?.id;
  const batches = !scoped && active && !summary?.wholeProject ? summary?.batches ?? [] : [];
  const ids = batches.length > 1 ? batches.map(batch => batch.id).join(",") : "";
  const key = [base, ids].join("/");
  const [live, setLive] = useState<Map<string, WorkspaceSummary>>(new Map());
  useEffect(() => {
    if (!ids || !summary || !active) return;
    setLive(previous => {
      const next = new Map(previous);
      for (const id of next.keys()) if (!summary.batches.some(batch => batch.id === id)) next.delete(id);
      next.set(active, summary);
      return next;
    });
  }, [active, summary, ids]);
  const [history, setHistory] = useState<History>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!ids) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      const pending = ids.split(",").filter(id => id !== active && !live.has(id));
      const results = new Map<string, WorkspaceSummary>();
      const prompts = new Map<string, string>();
      let failed = false;
      async function worker() {
        while (!signal.aborted && pending.length) {
          const id = pending.shift()!;
          try {
            const batch = await api<WorkspaceSummary>(base + "/generation/workspace-summary?" +
              new URLSearchParams({ batchId: id }), { signal });
            if (batch.batch?.id !== id) throw new Error("Unexpected batch");
            results.set(id, batch);
          } catch { failed = true; }
        }
      }
      const plans = api<{ plans: { id: string; prompt: string | null }[] }>(base + "/generation/plans", { signal })
        .then(data => { for (const plan of data.plans) if (plan.prompt) prompts.set(plan.id, plan.prompt); })
        .catch(() => { failed = true; });
      await Promise.all([plans, worker(), worker(), worker()]);
      if (!signal.aborted) setHistory({ key, prompts, failed, snapshots: results });
    }
    void load();
    return () => controller.abort();
  }, [base, ids, key, attempt]);

  const current = history?.key === key ? history : undefined;
  const variants = summary?.variants ?? [];
  const seen = new Set(variants.map(item => item.artifact?.assetId));
  const versions = new Map<string,typeof variants>();
  const revisionIds = new Set<string>();
  const snapshot = (id: string) => live.get(id) ?? current?.snapshots.get(id);
  // Newest first. A later successful replacement supersedes a rejected
  // specification, never another published asset with the same slot name.
  const published = new Set<string>();
  const outputs = !ids ? variants : batches.flatMap(batch => {
    const selected = batch.id === active;
    const data = selected ? summary : snapshot(batch.id);
    if (!data || data.project.id !== summary?.project.id) return [];
    return data.variants.flatMap(item => {
      const id = item.artifact?.assetId;
      if (!id) {
        if ((!selected && !(batch.id===batches[0]?.id && data.running)) || (item.status === "blocked" && published.has(item.slot.id))) return [];
        return [selected?item:{...item,batchId:batch.id}];
      }
      const version = item.originalVoxel ? { ...item, artifact: item.originalVoxel } : item;
      const revision=version.artifact!.revisionId;
      if (!revisionIds.has(revision)) {
        const entries=versions.get(id)??[];
        entries.push(selected ? version : { ...version, batchId: batch.id });
        versions.set(id,entries);
        revisionIds.add(revision);
      }
      published.add(item.slot.id);
      if (selected) return [item];
      if (seen.has(id)) return [];
      seen.add(id);
      return [{ ...item, batchId: batch.id }];
    });
  });
  return { batches, outputs, versions, snapshot, prompts: current?.prompts, failed: current?.failed, retry: () => retry(n => n + 1) };
}

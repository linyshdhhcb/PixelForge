import {
  batches, chat, currentModel, rasterize, retryableNames, retryPrompt, type Batch,
} from "./browser-generation";

export const pendingBrief = "pixelforge:online-brief";
export type Notice = "" | "storage" | "endpoint" | "model" | "drawing" | "connected" | "saved" | "format" | "network" | { http: string };

export function connectionError(error: unknown): Notice {
  const code = error instanceof Error ? error.message : "";
  if (/^HTTP \d{3}$/.test(code)) return { http: code };
  return code === "format" || error instanceof SyntaxError ? "format" : "network";
}

export type BrowserBrief = { project: string; prompt: string; size: number };
type Task = BrowserBrief & { failed: string[]; retry: string[]; rowId?: string };
type Session = { task?: Task; rows?: Batch[]; busy: boolean; deleting?: boolean; error: Notice; unsaved?: Batch };
const empty: Session = { busy: false, error: "" };
// One in-flight operation per page. Route changes do not own the request or
// its completion. Neither the store nor IndexedDB receives a model config.
let snapshot = empty;
const listeners = new Set<() => void>();
export const browserSession = () => snapshot;
export const serverSession = () => empty;
export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function update(patch: Partial<Session>) {
  snapshot = { ...snapshot, ...patch };
  for (const notify of listeners) notify();
}

export async function loadBatches() {
  const initial = snapshot;
  if (initial.busy) return;
  try {
    const rows = await batches();
    if (snapshot === initial) update({ rows });
  } catch {
    if (snapshot === initial) update({ error: "storage" });
  }
}

export async function removeBatch(id: string) {
  if (snapshot.busy) return;
  if (snapshot.unsaved?.id === id) {
    update({ unsaved: undefined, error: "" });
    return;
  }
  update({ busy: true, deleting: true });
  try {
    const rows = await batches(id);
    update({ rows, task: snapshot.task?.rowId === id ? undefined : snapshot.task });
  }
  catch { update({ error: "storage" }); }
  finally { update({ busy: false, deleting: false }); }
}

export async function generateBatch(brief: BrowserBrief, retry = false) {
  if (snapshot.busy || !snapshot.rows || snapshot.unsaved) return;
  const task: Task | undefined = retry ? snapshot.task : { ...brief, failed: [], retry: [] };
  if (!task || !task.project || !task.prompt.trim() || (retry && !task.retry.length)) return;
  const config = currentModel();
  if (!config) { update({ error: "model" }); return; }
  update({ busy: true, task, error: "" });
  try {
    const names = retry ? task.retry : undefined;
    const text = await chat(config, names ? retryPrompt(names) : task.prompt.trim(), task.size);
    let rendered;
    try { rendered = await rasterize(text, task.size, names); }
    catch { update({ error: "drawing" }); return; }
    const { sprites, failed } = rendered;
    const skipped = task.failed.filter(name => !names?.includes(name));
    const result = { ...task, failed: [...skipped, ...failed], retry: retryableNames(sprites, failed) };
    if (!sprites.length) { update({ task: result, error: "drawing" }); return; }
    const row = {
      id: crypto.randomUUID(), project: task.project, prompt: names?.join(", ") ?? task.prompt,
      sprites, created: Date.now(),
    };
    try {
      const rows = await batches(row);
      update({ rows, task: { ...result, rowId: row.id } });
      // A different brief may have arrived from Home while this job was running.
      try {
        if (sessionStorage.getItem(pendingBrief) === task.prompt) sessionStorage.removeItem(pendingBrief);
      } catch { /* The durable batch is already saved. */ }
    } catch {
      update({ task: result, unsaved: row, error: "storage" });
    }
  } catch (error) { update({ error: connectionError(error) }); }
  finally { update({ busy: false }); }
}

import { useEffect, useState } from "react";

export type Layer = {
  id: string; asset: string; revision: string; x: number; y: number; width: number;
  flip: boolean; hidden: boolean; locked: boolean; frame: number;
};

export function validLayer(n: Layer) {
  return n && [n.asset, n.id, n.revision].every(k => typeof k === "string" && k.length > 0 && k.length <= 512)
    && [n.x, n.y, n.width, n.frame].every(Number.isSafeInteger)
    && n.width >= 16 && n.width <= 2048 && n.frame >= 0 && n.frame < 1024
    && Math.abs(n.x) <= 1e7 && Math.abs(n.y) <= 1e7 && [n.flip, n.hidden, n.locked].every(k => typeof k === "boolean");
}

// Keep the existing shared array format. A missing key and an inaccessible
// store are different states: a failed read never grants permission to write.
type Snapshot = string | null | undefined;
type Issue = { kind: "conflict"; raw: string | null; count: number }
  | { kind: "invalid"; raw: string } | { kind: "unavailable" };

function read(key: string, tab = false): Snapshot {
  try { return (tab ? sessionStorage : localStorage).getItem(key); } catch { return undefined; }
}

function decode(raw: Snapshot): Layer[] | undefined {
  if (!raw || raw.length > 512 * 1024) return;
  try {
    const list: unknown = JSON.parse(raw);
    if (Array.isArray(list) && list.length <= 100 && list.every(validLayer)
      && new Set(list.map(n => n.id)).size === list.length) return list;
  } catch { /* Preserve unreadable shared data until the user decides. */ }
}

function problem(raw: Snapshot): Issue {
  if (raw === undefined) return { kind: "unavailable" };
  if (raw === null) return { kind: "conflict", raw, count: 0 };
  const list = decode(raw);
  return list ? { kind: "conflict", raw, count: list.length } : { kind: "invalid", raw };
}

export function useSceneDraft(project: string, initial: () => Layer[]) {
  const key = "pf:scene:1:" + project;
  const backup = "pf:scene:pending:1:" + project;
  const [store] = useState(() => {
    const raw = read(key);
    const saved = decode(raw);
    const pending = decode(read(backup, true));
    const start = pending ?? saved ?? initial();
    const body = JSON.stringify(start);
    const dirty = !!pending && body !== raw;
    const invalid = raw !== null && !saved;
    return {
      start, body, base: dirty || invalid ? undefined : raw,
      edited: dirty, memoryOnly: false, ticket: 0,
      issue: dirty || invalid ? problem(raw) : undefined,
    };
  });
  const [layers, set] = useState(store.start);
  const [issue, report] = useState<Issue | undefined>(store.issue);

  function keep() {
    if (!store.edited) return;
    try {
      sessionStorage.setItem(backup, store.body);
      store.memoryOnly = false;
    } catch { store.memoryOnly = true; }
  }
  function accept(raw: string | null) {
    store.base = raw;
    store.memoryOnly = false;
    try { sessionStorage.removeItem(backup); } catch {}
    report(undefined);
  }
  function inspect() {
    const raw = read(key);
    if (raw === store.body) return accept(raw);
    if (raw !== undefined && raw === store.base && !store.edited) return report(undefined);
    keep();
    report(problem(raw));
  }
  useEffect(() => {
    function changed(event: StorageEvent) {
      if (event.key === key || event.key === null) inspect();
    }
    function leaving(event: BeforeUnloadEvent) {
      if (store.memoryOnly) { event.preventDefault(); event.returnValue = true; }
    }
    window.addEventListener("storage", changed);
    window.addEventListener("beforeunload", leaving);
    // A tab may have written between the initial read and attaching the listener.
    inspect();
    return () => {
      store.ticket++;
      window.removeEventListener("storage", changed);
      window.removeEventListener("beforeunload", leaving);
    };
  }, [store, key]);

  function write(expected = store.base) {
    const ticket = ++store.ticket;
    keep();
    function commit() {
      if (ticket !== store.ticket) return;
      const current = read(key);
      if (current === store.body) return accept(current);
      if (current === undefined || current !== expected) return report(problem(current));
      try {
        localStorage.setItem(key, store.body);
        accept(store.body);
      } catch { report({ kind: "unavailable" }); }
    }
    // Serialize read/compare/write across tabs. Older WebViews still compare
    // synchronously on every edit, even if a storage event has not arrived.
    if (navigator.locks) {
      void navigator.locks.request(key, commit).catch(() => {
        if (ticket === store.ticket) report({ kind: "unavailable" });
      });
    } else commit();
  }
  function persist(next: Layer[]) {
    set(next);
    store.edited = true;
    store.body = JSON.stringify(next);
    write();
  }
  function loadSaved() {
    if (issue?.kind !== "conflict") return false;
    if (read(key) !== issue.raw) { inspect(); return false; }
    const next = issue.raw === null ? [] : decode(issue.raw);
    if (!next) return false;
    store.ticket++;
    store.edited = false;
    store.body = JSON.stringify(next);
    accept(issue.raw);
    set(next);
    return true;
  }
  function retry() {
    if (!store.edited) inspect();
    else write();
  }
  function overwrite() {
    if (!issue || issue.kind === "unavailable") return;
    store.edited = true;
    write(issue.raw);
  }
  return { layers, set, persist, issue, loadSaved, overwrite, retry, canLeave: () => !store.memoryOnly };
}

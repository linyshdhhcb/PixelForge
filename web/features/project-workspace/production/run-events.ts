"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "../../../shared/api-client";
import type { WorkspaceSummary } from "../types";

type Event = WorkspaceSummary["events"][number];

export function useRunEvents(url: string | null, running: boolean) {
  const [view, setView] = useState<{ url: string; items: Event[] }>();
  const kept = useRef<{ url: string; cursor: number; items: Event[] } | null>(null);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      let current = kept.current?.url === url ? kept.current : { url: url!, cursor: 0, items: [] };
      let received = 0;
      let failed = false;
      try {
        do {
          const search = current.cursor ? "?after=" + current.cursor : "";
          const { events } = await api<{ events: Event[] }>(url! + search, { signal: controller.signal });
          if (controller.signal.aborted) return;
          const bySeq = new Map(current.items.map(item => [item.seq, item]));
          let cursor = current.cursor;
          for (const event of events) {
            cursor = Math.max(cursor, event.seq);
            bySeq.set(event.seq, event);
          }
          received = cursor > current.cursor ? events.length : 0;
          current = { url: url!, cursor, items: [...bySeq.values()].sort((a, b) => b.seq - a.seq).slice(0, 100) };
          kept.current = current;
        } while (received >= 100);
        setView(current);
      } catch { failed = true; }
      if (!controller.signal.aborted && (running || failed)) timer = setTimeout(read, failed ? 3800 : 1500);
    }
    void read();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [url, running]);
  return view?.url === url ? view?.items : undefined;
}

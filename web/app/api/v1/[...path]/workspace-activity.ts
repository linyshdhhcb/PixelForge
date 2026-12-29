export async function workspaceActivity(upstream: URL, headers: Headers, requestSignal: AbortSignal, activeInterval = 1500) {
  const connection = new AbortController();
  const signal = AbortSignal.any([requestSignal, connection.signal]);
  const read = () => fetch(upstream, { headers, cache: "no-store", redirect: "manual", signal });
  const initial = await read();
  if (!initial.ok) return new Response(initial.body, { status: initial.status, headers: { "content-type": "application/json" } });
  // Unchanged snapshots are common while an agent is drawing. Compare the wire text first.
  // Normalize changed JSON before framing it so embedded newlines cannot become SSE fields.
  let wire = await initial.text();
  let summary = JSON.parse(wire) as { running: boolean };
  let payload = JSON.stringify(summary);
  let lastPayload = "";
  let heartbeat = Date.now();
  let timer: ReturnType<typeof setTimeout>;
  let onAbort: () => void;
  const encoder = new TextEncoder();

  return new Response(new ReadableStream({
    start(stream) {
      onAbort = () => {
        clearTimeout(timer);
        stream.close();
      };
      signal.addEventListener("abort", onAbort, { once: true });

      function send() {
        if (signal.aborted) return;
        if (payload !== lastPayload && (stream.desiredSize ?? 0) > 0) {
          stream.enqueue(encoder.encode(`data: ${payload}\n\n`));
          lastPayload = payload;
          heartbeat = Date.now();
        } else if (Date.now() - heartbeat >= 15_000 && (stream.desiredSize ?? 0) > 0) {
          stream.enqueue(encoder.encode(": keep-alive\n\n"));
          heartbeat = Date.now();
        }
        timer = setTimeout(update, summary.running ? activeInterval : 4500);
      }

      async function update() {
        try {
          const response = await read();
          if (!response.ok) throw new Error("workspace_unavailable");
          const next = await response.text();
          if (next !== wire) {
            wire = next;
            summary = JSON.parse(wire) as { running: boolean };
            payload = JSON.stringify(summary);
          }
          send();
        } catch {
          if (!signal.aborted) {
            signal.removeEventListener("abort", onAbort);
            stream.close();
          }
        }
      }

      if (signal.aborted) onAbort();
      else send();
    },
    cancel() {
      // A cancelled reader is already closed. Abort pending upstream IO and clear its timer.
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      connection.abort();
    },
  }), {
    headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" },
  });
}

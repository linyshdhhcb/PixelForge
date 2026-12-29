import { online, readSample } from "../shared/demo";
export class ApiError extends Error {
  constructor(code: string, readonly details?: { expected?: number; listed?: number; reason?: string }, readonly status?: number) {
    super(code);
  }
}

export async function requestApi(url: string, init: RequestInit = {}): Promise<Response> {
  if (init.signal && (!init.method || init.method === "GET" || init.method === "HEAD")) {
    // Let synchronous effect cleanup cancel a read before it reaches the server.
    await Promise.resolve();
    init.signal.throwIfAborted();
  }
  if (online) return readSample(url, init);
  return fetch(url, { ...init, cache: init.cache ?? "no-store" });
}

export async function api<T>(url: string, init: RequestInit = {}): Promise<T> {
  const response = await requestApi(url, init);
  if (!response.ok) {
    const failure = await response.json().catch(() => null);
    throw new ApiError(failure?.code ?? `http_${response.status}`, failure?.details, response.status);
  }
  return response.json();
}

export function post<T>(url: string, body: unknown, key?: string, signal?: AbortSignal) {
  return api<T>(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...(key ? { "idempotency-key": key } : {}) },
    body: JSON.stringify(body),
    signal,
  });
}

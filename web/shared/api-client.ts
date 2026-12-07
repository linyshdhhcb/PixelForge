export async function api<T>(url: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, { ...init, cache: "no-store" });
  if (!response.ok) {
    const failure = await response.json().catch(() => null);
    throw new Error(failure?.code ?? `http_${response.status}`);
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

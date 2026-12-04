const localHost = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i;
const requestHeaders = ["accept", "accept-language", "content-type", "idempotency-key", "if-none-match"];
const responseHeaders = [
  "content-type", "content-length", "content-disposition", "content-security-policy", "x-content-type-options",
  "etag", "cache-control", "location",
];

async function forward(request: Request, context: { params: Promise<{ path: string[] }> }) {
  const host = request.headers.get("host");
  const readOnly = request.method === "GET" || request.method === "HEAD";
  if (!host || !localHost.test(host)) {
    return Response.json({ code: "forbidden_host" }, { status: 403 });
  }
  if (!readOnly) {
    const origin = request.headers.get("origin");
    const site = request.headers.get("sec-fetch-site");
    if ((origin && origin !== `http://${host}`) || (site && site !== "same-origin" && site !== "none")) {
      return Response.json({ code: "forbidden_origin" }, { status: 403 });
    }
  }

  const { path } = await context.params;
  if (path.some((segment) => segment === "." || segment === ".." || !/^[A-Za-z0-9_-]+$/.test(segment))) {
    return Response.json({ code: "invalid_path" }, { status: 400 });
  }
  const upstream = new URL(`/api/v1/${path.join("/")}`, process.env.PIXELFORGE_API_ORIGIN ?? "http://127.0.0.1:3000");
  upstream.search = new URL(request.url).search;
  const headers = new Headers();
  for (const name of requestHeaders) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  let body: Uint8Array<ArrayBuffer> | undefined;
  if (!readOnly && request.body) {
    const limit = 1024 * 1024;
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      length += chunk.value.byteLength;
      if (length > limit) {
        await reader.cancel();
        return Response.json({ code: "payload_too_large" }, { status: 413 });
      }
      chunks.push(chunk.value);
    }
    body = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      body.set(chunk, offset);
      offset += chunk.byteLength;
    }
  }
  try {
    const result = await fetch(upstream, {
      method: request.method, headers, body, cache: "no-store", redirect: "manual", signal: request.signal,
    });
    const copied = new Headers();
    for (const name of responseHeaders) {
      const value = result.headers.get(name);
      if (value) copied.set(name, value);
    }
    return new Response(result.body, { status: result.status, headers: copied });
  } catch {
    return Response.json({ code: "api_unavailable" }, { status: 503 });
  }
}

export const GET = forward;
export const HEAD = forward;
export const POST = forward;
export const PUT = forward;

import { PIXEL_PROJECT_BYTES } from "../../../../../src/contracts/pixel-project";
import { MAX_RELEASE_REQUEST_BYTES } from "../../../../../src/contracts/release";
import { MAX_RIG_SOURCE_BYTES } from "../../../../../src/contracts/rig-import";
import { workspaceActivity } from "./workspace-activity";

const localHost = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i;
const requestHeaders = ["accept", "accept-language", "content-type", "idempotency-key", "if-none-match", "x-pixelforge-planning-activity", "x-pixelforge-selection"];
const responseHeaders = [
  "content-type", "content-length", "content-disposition", "content-security-policy", "x-content-type-options",
  "etag", "cache-control", "location", "x-pixelforge-trace-id", "x-pixelforge-request-id",
];

async function forward(request: Request, context: { params: Promise<{ path: string[] }> }) {
  const host = request.headers.get("host");
  const readOnly = request.method === "GET" || request.method === "HEAD";
  const configuredOrigin = process.env.PIXELFORGE_WEB_ORIGIN;
  const permittedOrigin = configuredOrigin?.startsWith("https://") && configuredOrigin === `https://${host}`
    ? configuredOrigin : host && localHost.test(host) && !configuredOrigin ? `http://${host}` : null;
  if (!permittedOrigin) {
    return Response.json({ code: "forbidden_host" }, { status: 403 });
  }
  if (!readOnly) {
    const origin = request.headers.get("origin");
    const site = request.headers.get("sec-fetch-site");
    if ((origin && origin !== permittedOrigin) || (site && site !== "same-origin" && site !== "none")) {
      return Response.json({ code: "forbidden_origin" }, { status: 403 });
    }
  }

  const { path } = await context.params;
  const publicProxy = configuredOrigin && host && !localHost.test(host);
  if (publicProxy && (path[0] === "settings" || path[0] === "diagnostics" ||
    (path[0] === "projects" && path.length === 3 && path[2] === "logs"))) {
    return Response.json({ code: "capability_missing" }, { status: 403 });
  }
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
  const accessToken = process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN;
  if (accessToken) headers.set("authorization", `Bearer ${accessToken}`);
  if (publicProxy) headers.set("x-pixelforge-public-proxy", "1");
  let body: Uint8Array<ArrayBuffer> | undefined;
  if (!readOnly && request.body) {
    const isRigUpload = request.method === "POST" && path.length === 3 && path[0] === "projects" && path[2] === "rig-sources" &&
      headers.get("content-type") === "application/octet-stream";
    const isReleaseInventory = request.method === "POST" && path[0] === "projects" &&
      ((path.length === 2 && path[1] === "launch") || (path.length === 4 && path[2] === "release" && ["inventory", "intake"].includes(path[3]!)));
    const pixelProject = !publicProxy && request.method === "POST" && path.length === 5 &&
      path[0] === "projects" && path[2] === "assets" && (path[4] === "pixel-project" || path[4] === "pixel-candidates");
    const limit = pixelProject ? PIXEL_PROJECT_BYTES : isRigUpload ? MAX_RIG_SOURCE_BYTES : isReleaseInventory ? MAX_RELEASE_REQUEST_BYTES : 1024 * 1024;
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
    const first = chunks[0];
    if (chunks.length === 1 && first?.buffer instanceof ArrayBuffer) {
      body = new Uint8Array(first.buffer, first.byteOffset, first.byteLength);
    } else {
      body = new Uint8Array(length);
      let offset = 0;
      for (const chunk of chunks) {
        body.set(chunk, offset);
        offset += chunk.byteLength;
      }
    }
  }
  try {
    if (request.method === "GET" && path.length === 4 && path[0] === "projects" &&
        path[2] === "generation" && (path[3] === "workspace-activity" || path[3] === "workspace-reply-stream")) {
      const replies = path[3] === "workspace-reply-stream";
      upstream.pathname = `/api/v1/projects/${path[1]}/generation/${replies ? "workspace-replies" : "workspace-summary"}`;
      return await workspaceActivity(upstream, headers, request.signal, replies ? 250 : 1500);
    }
    const result = await fetch(upstream, {
      method: request.method, headers, body, cache: "no-store", redirect: "manual", signal: request.signal,
    });
    const copied = new Headers();
    for (const name of responseHeaders) {
      const value = result.headers.get(name);
      if (value) copied.set(name, value);
    }
    // The Web client verifies the bytes before offering a local download.
    if (result.status === 200 && path.length === 5 && path[0] === "projects" &&
        path[2] === "exports" && path[4] === "download" && headers.get("accept") === "application/octet-stream") {
      copied.delete("content-disposition");
      copied.set("content-type", "application/octet-stream");
      copied.set("cache-control", "private, no-store");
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

export const PATCH = forward;
export const DELETE = forward;

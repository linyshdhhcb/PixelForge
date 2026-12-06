import { canonicalDigest } from "@/domain/canonical-json";
import { measure } from "./observability";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import sharp from "sharp";
import { z } from "zod";
import type { Provider } from "@/contracts/runtime-settings";
import { DomainFailure } from "./errors";
import { isLoopback, providerEndpoint } from "./runtime-settings";

const maxImageBytes = 20 * 1024 * 1024;

export async function limitedBody(response: Response, limit: number) {
  if (!response.body || Number(response.headers.get("content-length")) > limit) {
    await response.body?.cancel();
    throw new DomainFailure("provider_rejected", "The provider response is empty or exceeds the size limit.");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      bytes += chunk.value.byteLength;
      if (bytes > limit) throw new DomainFailure("provider_rejected", "The provider response exceeds the size limit.");
      chunks.push(chunk.value);
    }
    return Buffer.concat(chunks, bytes);
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function request(url: string, options: RequestInit) {
  let response: Response;
  try { response = await fetch(url, { ...options, redirect: "error" }); }
  catch {
    if (options.signal?.aborted && options.signal.reason?.name === "TimeoutError") {
      throw new DomainFailure("provider_unavailable", "The provider response timed out.");
    }
    options.signal?.throwIfAborted();
    throw new DomainFailure("provider_unavailable", "Could not reach the provider.");
  }
  if (!response.ok) {
    await response.body?.cancel();
    const code = response.status === 401 || response.status === 403 ? "provider_auth" : "provider_rejected";
    const retry = response.headers.get("retry-after");
    const delay = retry && (/^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now());
    throw new DomainFailure(code, "The provider rejected the request.", { providerStatus: response.status,
      ...(response.status === 429 && options.method === "POST" && { submissionRejected: true }),
      ...(typeof delay === "number" && Number.isFinite(delay) && delay > 0 && { retryAfterMs: delay }) });
  }
  return response;
}

function authHeaders(provider: Provider) {
  return provider.apiKey ? { authorization: "Bearer " + provider.apiKey } : undefined;
}

function deadline(ms: number, signal?: AbortSignal) {
  return signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms);
}

async function json(response: Response, max: number) {
  const body = await limitedBody(response, max);
  try { return JSON.parse(body.toString()) as unknown; }
  catch { throw new DomainFailure("provider_rejected", "The provider did not return valid JSON."); }
}

export function listProviderModels(provider: Provider, signal?: AbortSignal) {
  return measure("model.list", () => fetchProviderModels(provider, signal), "agent");
}

async function fetchProviderModels(provider: Provider, signal?: AbortSignal) {
  const response = await request(providerEndpoint(provider.baseUrl) + "/models", {
    headers: authHeaders(provider), signal: deadline(12_000, signal),
  });
  const parsed = z.object({ data: z.array(z.object({ id: z.string().min(1).max(180) })).max(10_000) })
    .safeParse(await json(response, 2 * 1024 * 1024));
  if (!parsed.success) throw new DomainFailure("provider_rejected", "This provider does not expose a supported model list. Enter the model ID manually.");
  return [...new Set(parsed.data.data.map(model => model.id))].sort().slice(0, 500);
}

function isPublicAddress(address: string) {
  if (isIP(address) === 6) return /^[23][0-9a-f]{3}:/i.test(address) && !/^2001:db8:/i.test(address);
  const [a, b] = address.split(".").map(Number);
  return a !== undefined && b !== undefined && a > 0 && a < 224 && ![10, 127, 192, 198].includes(a) &&
    !(a === 169 && b === 254) && !(a === 172 && b >= 16 && b <= 31) && !(a === 100 && b >= 64 && b <= 127);
}

async function downloadImage(urlString: string, base: string, signal: AbortSignal) {
  const url = URL.parse(urlString);
  const provider = new URL(base);
  if (!url || url.username || url.password || (url.protocol !== "https:" && !(url.origin === provider.origin && isLoopback(url.hostname)))) {
    throw new DomainFailure("provider_rejected", "The provider returned an unsupported image URL.");
  }
  if (url.origin !== provider.origin) {
    const addresses = await lookup(url.hostname.replace(/^\[|\]$/g, ""), { all: true }).catch(() => []);
    if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
      throw new DomainFailure("provider_rejected", "The provider returned an image URL outside its trusted network.");
    }
  }
  try { return await limitedBody(await request(url.href, { signal }), maxImageBytes); }
  catch { throw new DomainFailure("provider_unavailable", "Generated image could not be retrieved.", { submissionUnknown: true }); }
}

export function generateProviderImage(provider: Provider, prompt: string, signal?: AbortSignal) {
  return measure("model.request", async () => generateImage(provider, prompt, signal), "agent", { executor: "image",
    modelFingerprint: canonicalDigest({ baseUrl: provider.baseUrl, model: provider.modelId ?? null }) });
}

async function generateImage(provider: Provider, prompt: string, signal?: AbortSignal) {
  if (!provider.modelId) throw new DomainFailure("capability_missing", "Configure an Image model ID.");
  const base = providerEndpoint(provider.baseUrl);
  const timeout = deadline(85_000, signal);
  const response = await request(base + "/images/generations", {
    method: "POST", signal: timeout, headers: { "content-type": "application/json", ...authHeaders(provider) },
    body: JSON.stringify({ model: provider.modelId, prompt, n: 1, size: "1024x1024" }),
  });
  const parsed = z.object({ data: z.array(z.object({ b64_json: z.string().optional(), url: z.string().max(4096).optional() })).min(1) })
    .safeParse(await json(response, Math.ceil(maxImageBytes * 4 / 3) + 65536));
  const item = parsed.success ? parsed.data.data[0] : undefined;
  const encoded = item?.b64_json;
  const bytes = encoded && /^[A-Za-z0-9+/]+={0,2}$/.test(encoded) ? Buffer.from(encoded, "base64")
    : item?.url ? await downloadImage(item.url, base, timeout) : null;
  if (!bytes?.length || bytes.length > maxImageBytes) throw new DomainFailure("provider_rejected", "The provider returned no usable image.");
  const options = { limitInputPixels: 16_777_216, failOn: "error" } as const;
  try {
    const image = sharp(bytes, options);
    const meta = await image.metadata();
    if (!meta.format || !["png", "jpeg", "webp"].includes(meta.format) || (meta.pages ?? 1) > 1) {
      throw new Error("Unexpected image format");
    }
    return image;
  } catch { throw new DomainFailure("validation_failed", "Image validation failed. Use a provider that returns PNG, JPEG or WebP."); }
}

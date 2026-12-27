import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { linkSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { AgentSelection, Provider, ProviderView, RuntimeSettingsInput, RuntimeSettingsView } from "@/contracts/runtime-settings";
import type { PixelEnginePreference } from "@/contracts/asset-plan";
import { canonicalDigest, canonicalJson } from "@/domain/canonical-json";
import { DomainFailure } from "./errors";
import type { Studio } from "./studio";

type Settings = { chat?: Provider; image?: Provider; agent: AgentSelection };
export type AsepriteReviewSettings = { codexPath: string; model?: string };
export type ReviewOptions = { engines: string[]; reviewer?: AsepriteReviewSettings };
export function reviewOptions(): ReviewOptions {
  const requested = process.env.PIXELFORGE_VISUAL_REVIEW_ENGINES?.split(",").map(name => name.trim()) ?? [];
  const engines = ["aseprite", "pixelbolt"].filter(name => requested.includes(name));
  const codexPath = process.env.PIXELFORGE_VISUAL_REVIEW_CODEX_PATH?.trim();
  const model = process.env.PIXELFORGE_VISUAL_REVIEW_CODEX_MODEL?.trim();
  const executable = codexPath && engines.length ? Bun.which(codexPath) : null;
  return { engines, ...(executable && { reviewer: { codexPath: executable, ...(model && { model }) } }) };
}
export type Execution = Settings & { voxel?: true; production: "agent" | "image"; pixelEnginePreference?: PixelEnginePreference;
  asepriteReview?: AsepriteReviewSettings; visualCheck?: ReviewOptions };
type RuntimeStore = Pick<Studio, "db" | "config">;
const builtin = { mode: "builtin" } as const;

export function localSettingsOnly(publicProxy = false) {
  const origin = process.env.PIXELFORGE_WEB_ORIGIN;
  if (publicProxy || (origin && !isLoopback(URL.parse(origin)?.hostname))) {
    throw new DomainFailure("capability_missing", "Model and local Agent settings are available only in a local workspace.");
  }
}

export function isLoopback(host?: string) {
  return !!host && ["localhost", "127.0.0.1", "[::1]"].includes(host);
}

export function providerEndpoint(baseUrl: string) {
  const url = URL.parse(baseUrl);
  if (!url || url.username || url.password || url.search || url.hash ||
      (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback(url.hostname)))) {
    throw new DomainFailure("validation_failed", "Enter an HTTPS provider URL or a local HTTP URL without credentials or query parameters.");
  }
  return url.href.replace(/\/+$/, "");
}

export function environmentProvider(kind: "chat" | "image"): Provider | undefined {
  const prefix = kind === "chat" ? "OPENAI" : "PIXELFORGE_IMAGE";
  const modelId = process.env[prefix + "_MODEL"]?.trim() ?? "";
  const baseUrl = process.env[prefix + "_BASE_URL"]?.trim();
  if (!baseUrl) return undefined;
  const provider = process.env[prefix + "_PROVIDER"]?.trim() || (URL.parse(baseUrl)?.hostname === "api.deepseek.com" ? "DeepSeek" : "OpenAI compatible");
  return { provider, modelId, baseUrl, apiKey: process.env[prefix + "_API_KEY"]?.trim() || null,
    ...(kind === "chat" && process.env.PIXELFORGE_CHAT_IMAGE_INPUT === "true" && { imageInput: true }) };
}

function encryptionKey(studio: RuntimeStore, initialize = false) {
  // Keep the key outside SQLite and backup payloads. Publish an already-written key atomically.
  const file = path.join(studio.config.paths.dataDir, ".runtime-settings-key");
  try { return readFileSync(file); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (!initialize || studio.db.get("SELECT 1 FROM runtime_configurations LIMIT 1")) {
    throw new DomainFailure("capability_missing", "Restore the workspace encryption key before using saved execution settings.");
  }
  const temporary = file + "." + randomBytes(12).toString("hex");
  const proposed = randomBytes(32);
  writeFileSync(temporary, proposed, { mode: 0o600, flag: "wx" });
  try { linkSync(temporary, file); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  } finally { unlinkSync(temporary); }
  return readFileSync(file);
}

function persist(studio: RuntimeStore, value: Settings | Execution) {
  const key = encryptionKey(studio, true);
  const plaintext = canonicalJson(value);
  const id = createHmac("sha256", key).update(plaintext).digest("hex");
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(id));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const payload = Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]).toString("base64");
  studio.db.run("INSERT OR IGNORE INTO runtime_configurations (id, payload) VALUES (:id, :payload)", { id, payload });
  return id;
}

function restore<T extends Settings>(studio: RuntimeStore, id: string): T {
  const row = studio.db.get<{ payload: string }>("SELECT payload FROM runtime_configurations WHERE id = :id", { id });
  if (!row) throw new DomainFailure("revision_conflict", "The saved execution configuration is unavailable.");
  try {
    const payload = Buffer.from(row.payload, "base64");
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(studio), payload.subarray(0, 12));
    decipher.setAAD(Buffer.from(id));
    decipher.setAuthTag(payload.subarray(12, 28));
    return JSON.parse(Buffer.concat([decipher.update(payload.subarray(28)), decipher.final()]).toString()) as T;
  } catch {
    throw new DomainFailure("capability_missing", "Cannot open workspace settings. Check the workspace encryption key.");
  }
}

function current(studio: RuntimeStore) {
  const revision = studio.db.get<{ revision_id: string }>("SELECT revision_id FROM runtime_preferences WHERE id = 1")?.revision_id ?? null;
  const value: Settings = revision ? restore(studio, revision) : { agent: builtin };
  return { revision, value };
}

export function providerView(provider: Provider, source: ProviderView["source"]): ProviderView {
  return { provider: provider.provider, baseUrl: provider.baseUrl, modelId: provider.modelId, hasKey: !!provider.apiKey, source,
    ...(provider.imageInput !== undefined && { imageInput: provider.imageInput }) };
}

function characterReviewer(){
  const configured=process.env.PIXELFORGE_VISUAL_REVIEW_CODEX_PATH?.trim() ||
    process.env.PIXELFORGE_ASEPRITE_REVIEW_CODEX_PATH?.trim();
  const codexPath=configured && Bun.which(configured);
  const model=process.env.PIXELFORGE_VISUAL_REVIEW_CODEX_MODEL?.trim();
  return codexPath ? {codexPath,...(model && {model})} : undefined;
}
export function readSettings(studio: RuntimeStore): RuntimeSettingsView {
  const { revision, value } = current(studio);
  function view(kind: "chat" | "image") {
    const provider = value[kind] ?? environmentProvider(kind);
    return provider ? providerView(provider, value[kind] ? "saved" : "environment") : null;
  }
  const check = reviewOptions();
  return { revision, characterReviewAvailable:!!characterReviewer(), ...(check.engines.length && { visualCheck: { engines: check.engines, reviewer: check.reviewer ? 'codex' as const : 'none' as const, requiresImageProof: true } }), chat: view("chat"), image: view("image"), agent: value.agent };
}

function resolveProvider(input: Provider, stored?: Provider, environment?: Provider) {
  const baseUrl = providerEndpoint(input.baseUrl);
  const previous = stored ?? environment;
  const previousUrl = previous && URL.parse(previous.baseUrl)?.href.replace(/\/+$/, "");
  const apiKey = input.apiKey === undefined && previous && previousUrl === baseUrl &&
      previous.provider.toLowerCase() === input.provider.toLowerCase() ? previous.apiKey : input.apiKey;
  const imageInput = input.imageInput ?? (previousUrl === baseUrl && previous?.modelId === input.modelId ? previous.imageInput : undefined);
  return { provider: input.provider, modelId: input.modelId, baseUrl, apiKey: apiKey ?? null, ...(imageInput !== undefined && { imageInput }) };
}

export function draftProvider(studio: RuntimeStore, kind: "chat" | "image", input?: Provider) {
  const stored = current(studio).value[kind];
  const environment = environmentProvider(kind);
  return input ? resolveProvider(input, stored, environment) : stored ?? environment;
}

export function saveSettings(studio: RuntimeStore, input: RuntimeSettingsInput) {
  return studio.db.transaction(() => {
    const { revision, value } = current(studio);
    if (input.revision !== revision) throw new DomainFailure("revision_conflict", "Settings changed. Reload before saving again.");
    for (const kind of ["chat", "image"] as const) {
      const draft = input[kind];
      if (draft === null) delete value[kind];
      if (draft) value[kind] = resolveProvider(draft, value[kind], environmentProvider(kind));
    }
    if (input.agent) value.agent = input.agent;
    const id = persist(studio, value);
    studio.db.run("INSERT INTO runtime_preferences (id, revision_id) VALUES (1, :id) ON CONFLICT (id) DO UPDATE SET revision_id = :id", { id });
    return readSettings(studio);
  });
}

export function freezeExecution(studio: RuntimeStore, production: Execution["production"] = "agent", publicProxy = false,
  pixelEnginePreference: PixelEnginePreference = "auto", joint=false, voxel=false) {
  const { value } = current(studio);
  const agent = value.agent;
  const chat = agent.mode === "builtin" ? value.chat ?? environmentProvider("chat") : undefined;
  const image = production === "image" ? value.image ?? environmentProvider("image") : undefined;
  if (agent.mode === "local" || production === "image" || pixelEnginePreference === "aseprite") localSettingsOnly(publicProxy);
  if (voxel) {
    localSettingsOnly(publicProxy);
    if (production !== "agent" || joint) throw new DomainFailure("validation_failed", "Voxels require a static Agent request.");
    const execution: Execution = { agent, production, voxel: true, ...(chat && { chat }) };
    return { execution, id: persist(studio, execution) };
  }
  const codexPath = production === "agent" && pixelEnginePreference === "aseprite"
    ? process.env.PIXELFORGE_ASEPRITE_REVIEW_CODEX_PATH?.trim() : undefined;
  const model = process.env.PIXELFORGE_ASEPRITE_REVIEW_CODEX_MODEL?.trim();
  const check = reviewOptions();
  if(joint){
    localSettingsOnly(publicProxy);
    const reviewer=characterReviewer();
    if(!reviewer || production!=="agent" || pixelEnginePreference!=="pixelbolt")
      throw new DomainFailure("capability_missing","Four-direction idle requires local PixelBolt and a visual reviewer.");
    check.engines=["pixelbolt"];
    check.reviewer=reviewer;
  }
  const allow = production === "agent" && !publicProxy && check.engines.includes(pixelEnginePreference === "auto" ? "pixelbolt" : pixelEnginePreference);
  if (allow && check.reviewer) localSettingsOnly(publicProxy);
  const execution: Execution = { agent, production, ...(allow && { visualCheck: check }), ...(chat && { chat }), ...(image && { image }),
    ...(codexPath && { asepriteReview: { codexPath, ...(model && { model }) } }),
    ...(production === "agent" && pixelEnginePreference !== "auto" && { pixelEnginePreference }) };
  return { execution, id: persist(studio, execution) };
}

export function executionById(studio: RuntimeStore, id: string, publicProxy = false) {
  const execution = restore<Execution>(studio, id);
  if (execution.voxel || execution.agent.mode === "local" || execution.visualCheck?.reviewer || execution.production === "image" || execution.pixelEnginePreference === "aseprite") localSettingsOnly(publicProxy);
  return execution;
}

export function agentIdentity(agent: Extract<AgentSelection, { mode: "local" }>) {
  return { id: agent.command.name, fingerprint: canonicalDigest({ acp: agent.command }) };
}

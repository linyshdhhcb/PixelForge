import path from "node:path";
import {
  createAgentSession, createExtensionRuntime, defineTool, ModelRuntime,
  SessionManager, SettingsManager, type ResourceLoader,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { z } from "zod";
import { canonicalDigest } from "@/domain/canonical-json";
import { tx } from "@/i18n/locales";
import { DomainFailure } from "@/server/errors";
import { reservePlannerSession } from "@/server/trial-quota";

const providerId = "pixelforge";

function configuration() {
  const id = process.env.OPENAI_MODEL?.trim();
  const endpoint = process.env.OPENAI_BASE_URL?.trim();
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!id || !endpoint) throw new DomainFailure("capability_missing", tx("Configure o modelo de planejamento", "Configure the planning model"));
  const url = URL.parse(endpoint);
  const local = !!url && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (!url || (url.protocol !== "https:" && !(local && url.protocol === "http:"))
    || url.username || url.password || url.search || url.hash || (!local && !key)) {
    throw new DomainFailure("provider_auth", tx("Configuração do modelo inválida", "Invalid model endpoint or credentials"));
  }
  const baseUrl = url.href.replace(/\/$/, "");
  return { id, baseUrl, key, local, deepseek: url.hostname === "api.deepseek.com",
    identity: { id, fingerprint: canonicalDigest({ id, baseUrl }) } };
}

export function activePlannerModel() {
  return configuration().identity;
}

// This runtime discovers no repository resources and exposes exactly one typed result tool.
export async function runPlanner<T>(input: {
  dataDir: string;
  instruction: string;
  context: unknown;
  toolName: string;
  description: string;
  schema: z.ZodType<T>;
  signal?: AbortSignal;
  maxOutputTokens?: number;
}): Promise<{ value: T; model: ReturnType<typeof activePlannerModel> }> {
  const config = configuration();
  input.signal?.throwIfAborted();
  reservePlannerSession(input.dataDir);
  const agentDir = path.join(input.dataDir, "agent");
  const runtime = await ModelRuntime.create({
    authPath: path.join(agentDir, "auth.json"), modelsPath: null, refreshOnCreate: false,
  });
  runtime.registerProvider(providerId, {
    baseUrl: config.baseUrl, api: "openai-completions", apiKey: config.key || "pixel-local",
    models: [{
      id: config.id, name: config.id, input: ["text"], reasoning: config.deepseek,
      contextWindow: input.maxOutputTokens ? 16384 : 8192, maxTokens: input.maxOutputTokens ?? 2500,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      compat: { supportsDeveloperRole: false, supportsStore: false, maxTokensField: "max_tokens",
        supportsUsageInStreaming: !config.local, ...(config.deepseek ? { thinkingFormat: "deepseek" as const } : {}) },
    }],
  });
  let accepted: { value: T } | undefined;
  let issues: { path: string; code: string }[] | undefined;
  const reply = (text: string) => ({ content: [{ type: "text" as const, text }], details: {} });
  const parameters = z.toJSONSchema(input.schema, { io: "input" });
  delete parameters.$schema;
  const tool = defineTool({
    name: input.toolName, label: "Submit validated result", description: input.description,
    parameters: Type.Unsafe<unknown>(parameters),
    async execute(_id, candidate) {
      if (accepted) return reply("Already saved. Finish.");
      const parsed = input.schema.safeParse(candidate);
      if (!parsed.success) {
        const rejected = parsed.error.issues.slice(0, 4);
        issues = rejected.map(issue => ({ path: issue.path.join("."), code: issue.code }));
        return reply(rejected.map(issue => `${issue.path.join(".")}: ${issue.message}`).join("\n"));
      }
      accepted = { value: parsed.data };
      return reply("Valid result saved. Finish now.");
    },
  });
  const resourceLoader: ResourceLoader = {
    getExtensions: () => ({ extensions: [], errors: [], runtime: createExtensionRuntime() }),
    getSkills: () => ({ skills: [], diagnostics: [] }), getPrompts: () => ({ prompts: [], diagnostics: [] }),
    getThemes: () => ({ themes: [], diagnostics: [] }), getAgentsFiles: () => ({ agentsFiles: [] }),
    getSystemPrompt: () => input.instruction, getSystemPromptSource: () => undefined,
    getAppendSystemPrompt: () => [], getAppendSystemPromptSources: () => [], extendResources: () => {},
    reload: async () => {},
  };
  const model = runtime.getModel(providerId, config.id);
  if (!model) throw new DomainFailure("provider_unavailable", tx("Modelo indisponível", "Planning model unavailable"));
  const { session } = await createAgentSession({
    cwd: input.dataDir, agentDir, model, modelRuntime: runtime, resourceLoader, noTools: "builtin",
    tools: [input.toolName], customTools: [tool], thinkingLevel: "off",
    sessionManager: SessionManager.inMemory(input.dataDir),
    settingsManager: SettingsManager.inMemory({ retry: { enabled: false }, compaction: { enabled: false } }),
  });

  let turns = 0;
  let stopped = false;
  const stop = () => { stopped = true; void session.abort(); };
  const unsubscribe = session.subscribe(event => { if (event.type === "turn_start" && ++turns > 4) stop(); });
  const timer = setTimeout(stop, 60_000);
  input.signal?.addEventListener("abort", stop, { once: true });
  try {
    const tools = session.getActiveToolNames();
    if (tools.length !== 1 || tools[0] !== input.toolName) throw new Error("Unexpected planning tools");
    input.signal?.throwIfAborted();
    await session.prompt(JSON.stringify(input.context));
    const firstReply = session.messages.findLast(message => message.role === "assistant");
    if (!accepted && !stopped && turns < 4 && firstReply?.role === "assistant" &&
        (firstReply.stopReason === "stop" || firstReply.stopReason === "length")) {
      input.signal?.throwIfAborted();
      await session.prompt(`Submit the result now by calling ${input.toolName}, using the same brief and schema. Finish after a valid submission.`);
    }
    input.signal?.throwIfAborted();
    if (accepted) return { value: (accepted as { value: T }).value, model: config.identity };
    if (stopped) throw new DomainFailure("provider_unavailable", tx("Tempo limite do planejador excedido", "Planning run limit reached"));
    const message = session.messages.findLast(message => message.role === "assistant");
    const failure = message?.role === "assistant" ? message.errorMessage : undefined;
    if (failure && /\b401\b|authentication_error/i.test(failure)) {
      throw new DomainFailure("provider_auth", tx("O serviço recusou a chave de API", "The service rejected the API key"));
    }
    const status = failure?.match(/^([45]\d\d)\b/)?.[1];
    throw new DomainFailure("provider_rejected", tx("O modelo não entregou um plano válido", "The model did not submit a valid plan"),
      status ? { providerStatus: Number(status) } : issues ? { issues } : undefined);
  } catch (error) {
    input.signal?.throwIfAborted();
    if (error instanceof DomainFailure) throw error;
    throw new DomainFailure("provider_unavailable", tx("Não foi possível chamar o modelo", "Unable to call the planning model"));
  } finally {
    input.signal?.removeEventListener("abort", stop);
    clearTimeout(timer);
    unsubscribe();
    session.dispose();
  }
}

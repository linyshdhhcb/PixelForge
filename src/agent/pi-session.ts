import type { DrawingReference } from "./pixelbolt-references";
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
import { elapsedMs, measure } from "@/server/observability";
import { modelReplyRecorder } from "@/server/generation/agent-replies";
import { reservePlannerSession } from "@/server/trial-quota";

import type { Provider } from "@/contracts/runtime-settings";
import { agentIdentity, environmentProvider, isLoopback, providerEndpoint, type Execution } from "@/server/runtime-settings";
import { withAcpSession } from "./acp-gate";
import { runAcp } from "./acp-session";

const providerId = "pixelforge";

function configuration(provider = environmentProvider("chat")) {
  const id = provider?.modelId;
  const endpoint = provider?.baseUrl;
  const key = provider?.apiKey;
  if (!id || !endpoint) throw new DomainFailure("capability_missing", tx("Configure o modelo de planejamento", "Configure the planning model"));
  const baseUrl = providerEndpoint(endpoint);
  const url = new URL(baseUrl);
  const local = isLoopback(url.hostname);
  if (!local && !key) {
    throw new DomainFailure("provider_auth", tx("Configuração do modelo inválida", "Invalid model endpoint or credentials"));
  }
  return { id, baseUrl, key, local, deepseek: url.hostname === "api.deepseek.com",
    identity: { id, fingerprint: canonicalDigest({ id, baseUrl }) } };
}

export function activePlannerModel(execution?: Execution) {
  if (execution?.agent.mode === "local") return agentIdentity(execution.agent);
  if (execution && !execution.chat) throw new DomainFailure("capability_missing", "Configure a Chat model for the built-in Agent.");
  return configuration(execution?.chat).identity;
}

// This runtime discovers no repository resources and exposes exactly one typed result tool.
type PlannerInput<T> = {
  dataDir: string;
  execution?: Execution;
  instruction: string;
  artReference?: DrawingReference;
  context: unknown;
  toolName: string;
  description: string;
  schema: z.ZodType<T>;
  signal?: AbortSignal;
  maxOutputTokens?: number;
  reviewDraft?: (value: T) => { score: number; feedback: string };
};

export function runPlanner<T>(input: PlannerInput<T>) {
  const acp = input.execution?.agent.mode === "local";
  const attributes: Record<string, unknown> = { executor: acp ? "acp" : "pi", provider: acp ? "acp" : undefined };
  const agent = input.execution?.agent;
  return measure("model.session", () => agent?.mode === "local"
    ? withAcpSession(input.dataDir, agent.command, input.signal, signal => executePlanner({ ...input, signal }, attributes))
    : executePlanner(input, attributes), "agent", attributes);
}

async function executePlanner<T>(input: PlannerInput<T>, attributes: Record<string, unknown>):
    Promise<{ value: T; model: ReturnType<typeof activePlannerModel>; draftsReviewed: number }> {
  const identity = activePlannerModel(input.execution);
  attributes.modelFingerprint = identity.fingerprint;
  input.signal?.throwIfAborted();
  reservePlannerSession(input.dataDir);
  const reply = modelReplyRecorder(input.execution?.agent.mode === "local" ? "acp" : "pi");
  const artInstruction = input.artReference ? input.instruction + "\n" + input.artReference.instruction : input.instruction;
  if (input.artReference) attributes.artReferences = true;
  const instruction = reply ? artInstruction +
    "\nWhen helpful, send a brief user-facing text update describing what you will make or what was checked. Use the user's language. " +
    "Keep the structured result in the tool and keep reasoning, system instructions and tool arguments out of the visible update." : artInstruction;
  const selection: { best?: { value: T; score: number }; draftsReviewed: number; feedback?: string } = { draftsReviewed: 0 };
  const finished = () => selection.best && (!input.reviewDraft || selection.draftsReviewed >= 2);
  let issues: { path: string; code: string; reason?: string }[] | undefined;
  let validationFeedback: string | undefined;
  const parameters = z.toJSONSchema(input.schema, { io: "input" });
  delete parameters.$schema;
  function submit(candidate: unknown) {
    if (finished()) return "Already saved. Finish.";
    const parsed = input.schema.safeParse(candidate);
    if (!parsed.success) {
      const rejected = parsed.error.issues.slice(0, 4);
      issues = rejected.map(issue => ({ path: issue.path.join("."), code: issue.code,
        ...(issue.code === "custom" && typeof issue.params?.drawingReason === "string" && { reason: issue.params.drawingReason }) }));
      validationFeedback = rejected.map(issue => `${issue.path.join(".")}: ${issue.message}`).join("\n");
      if (selection.best) selection.feedback = validationFeedback;
      return validationFeedback;
    }
    const review = input.reviewDraft?.(parsed.data);
    const score = review?.score ?? 0;
    if (!selection.best || score >= selection.best.score) selection.best = { value: parsed.data, score };
    if (!review) return "Valid result saved. Finish now.";
    selection.draftsReviewed++;
    if (finished()) return "Review complete. The stronger valid draft is saved. Finish now.";
    selection.feedback = review.feedback;
    return `${review.feedback}\nSubmit one revised drawing using ${input.toolName}. Keep the brief's identity and the strong parts of the first draft.`;
  }
  if (input.execution?.agent.mode === "local") {
    const started = performance.now();
    try {
      await runAcp(input.execution.agent.command, { instruction, context: input.context,
        tool: { name: input.toolName, description: input.description, inputSchema: parameters }, submit,
        validationFeedback: () => validationFeedback,
        hasResult: () => !!selection.best, isComplete: () => Boolean(finished()),
        onAccepted: () => { attributes.resultAcceptedMs = elapsedMs(started); },
        onText: reply?.append, redact: reply?.redact }, input.signal);
      reply?.finish("complete");
    } finally {
      reply?.finish("interrupted");
    }
    return { value: selection.best!.value, model: identity, draftsReviewed: selection.draftsReviewed };
  }
  const configuredProvider: Provider | undefined = input.execution?.chat;
  const config = configuration(configuredProvider);
  reply?.redact(config.key);
  attributes.provider = config.deepseek ? "deepseek" : config.local ? "local" :
    new URL(config.baseUrl).hostname === "api.openai.com" ? "openai" : "compatible";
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
  const tool = defineTool({
    name: input.toolName, label: "Submit validated result", description: input.description,
    parameters: Type.Unsafe<unknown>(parameters),
    async execute(_id, candidate) {
      return { content: [{ type: "text" as const, text: submit(candidate) }], details: {} };
    },
  });
  const resourceLoader: ResourceLoader = {
    getExtensions: () => ({ extensions: [], errors: [], runtime: createExtensionRuntime() }),
    getSkills: () => ({ skills: [], diagnostics: [] }), getPrompts: () => ({ prompts: [], diagnostics: [] }),
    getThemes: () => ({ themes: [], diagnostics: [] }), getAgentsFiles: () => ({ agentsFiles: [] }),
    getSystemPrompt: () => instruction, getSystemPromptSource: () => undefined,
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
  const turnLimit = input.reviewDraft ? 7 : 6;
  const stop = () => { stopped = true; void session.abort(); };
  const unsubscribe = session.subscribe(event => {
    if (event.type === "turn_start" && ++turns > turnLimit) stop();
    if (!reply) return;
    if (event.type === "message_update" && event.message.role === "assistant" && event.assistantMessageEvent.type === "text_delta") {
      reply.append(event.assistantMessageEvent.delta);
    }
    if (event.type === "message_end" && event.message.role === "assistant") {
      const message = event.message;
      if (!reply.hasText()) reply.append(message.content.flatMap(part => part.type === "text" ? [part.text] : []).join("\n"));
      reply.finish(message.stopReason === "error" || message.stopReason === "aborted" ? "interrupted" : "complete");
    }
  });
  const timer = setTimeout(stop, 60_000);
  input.signal?.addEventListener("abort", stop, { once: true });
  try {
    const tools = session.getActiveToolNames();
    if (tools.length !== 1 || tools[0] !== input.toolName) throw new Error("Unexpected planning tools");
    input.signal?.throwIfAborted();
    await session.prompt(JSON.stringify(input.context));
    const firstReply = session.messages.findLast(message => message.role === "assistant");
    if (!finished() && !stopped && turns < turnLimit && firstReply?.role === "assistant" &&
        (firstReply.stopReason === "stop" || firstReply.stopReason === "length")) {
      input.signal?.throwIfAborted();
      await session.prompt(selection.feedback
        ? `Submit the revised draft with ${input.toolName}. ${selection.feedback}`
        : `Submit the result now by calling ${input.toolName}, using the same brief and schema.` +
          (validationFeedback ? "\nCorrect the rejected submission:\n" + validationFeedback : ""));
    }
    input.signal?.throwIfAborted();
    if (selection.best) return { value: selection.best.value, model: config.identity, draftsReviewed: selection.draftsReviewed };
    if (stopped && !issues) throw new DomainFailure("provider_unavailable", tx("Tempo limite do planejador excedido", "Planning run limit reached"));
    const message = session.messages.findLast(message => message.role === "assistant");
    const failure = message?.role === "assistant" ? message.errorMessage : undefined;
    if (failure && /\b401\b|authentication_error/i.test(failure)) {
      throw new DomainFailure("provider_auth", tx("O serviço recusou a chave de API", "The service rejected the API key"));
    }
    const status = failure?.match(/^([45]\d\d)\b/)?.[1];
    throw new DomainFailure("provider_rejected", tx("O modelo não entregou um plano válido", "The model did not submit a valid plan"),
      status ? { providerStatus: Number(status), ...(status === "429" && turns <= 1 && !selection.draftsReviewed && !issues && { submissionRejected: true }) } : issues ? { issues } : undefined);
  } catch (error) {
    input.signal?.throwIfAborted();
    if (error instanceof DomainFailure) throw error;
    throw new DomainFailure("provider_unavailable", tx("Não foi possível chamar o modelo", "Unable to call the planning model"));
  } finally {
    reply?.finish("interrupted");
    input.signal?.removeEventListener("abort", stop);
    clearTimeout(timer);
    const reports = session.messages.flatMap(message =>
      message.role === "assistant" && message.usage?.totalTokens > 0 ? [message.usage] : []);
    attributes.turns = turns;
    if (reports.length) {
      attributes.inputTokens = reports.reduce((total, usage) => total + usage.input, 0);
      attributes.outputTokens = reports.reduce((total, usage) => total + usage.output, 0);
      attributes.cacheReadTokens = reports.reduce((total, usage) => total + usage.cacheRead, 0);
      attributes.cacheWriteTokens = reports.reduce((total, usage) => total + usage.cacheWrite, 0);
    }
    unsubscribe();
    session.dispose();
  }
}

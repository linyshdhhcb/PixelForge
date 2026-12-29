import type { DrawingReference } from "./pixelbolt-references";
import { searchArtLibrary, describeArtMatches } from "./art-library-search";
import path from "node:path";
import {
  createAgentSession, createExtensionRuntime, defineTool, ModelRuntime,
  SessionManager, SettingsManager, type ResourceLoader,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { z } from "zod";
import { draftRecorder } from "./draft-evidence";
import { canonicalDigest } from "@/domain/canonical-json";
import { tx } from "@/i18n/locales";
import { DomainFailure } from "@/server/errors";
import { elapsedMs, measure, observe } from "@/server/observability";
import { correctionReason, submissionIssue, type CorrectionReason, type SubmissionIssue, type SubmissionFailure } from "@/contracts/submission-diagnostics";
import { previewReporter, drawingProgressReporter, modelReplyRecorder } from "@/server/generation/agent-replies";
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
    imageInput: provider?.imageInput === true,
    identity: { id, fingerprint: canonicalDigest({ id, baseUrl, ...(provider?.imageInput && { imageInput: true }) }) } };
}

export function activePlannerModel(execution?: Execution) {
  if (execution?.agent.mode === "local") return agentIdentity(execution.agent);
  if (execution && !execution.chat) throw new DomainFailure("capability_missing", "Configure a Chat model for the built-in Agent.");
  return configuration(execution?.chat).identity;
}

// The built-in session has one result tool and, for catalog-guided artwork, a read-only lookup.
type PlannerInput<T> = {
  dataDir: string;
  execution?: Execution;
  instruction: string;
  artReference?: DrawingReference;
  referencePng?:Uint8Array;
  context: unknown;
  toolName: string;
  description: string;
  schema: z.ZodType<T>;
  signal?: AbortSignal;
  maxOutputTokens?: number;
  initialSubmission?: T;
  draftLimit?: 1 | 2;
  reviewDraft?: (value: T) => DraftReview | Promise<DraftReview>;
};

type DraftReview = { score: number; feedback: string; previewPng?: Uint8Array; canvasPng?: Uint8Array; preferReviewed?: boolean } |
  { rejected: true; feedback: string; reason: string } | { pending: true; feedback: string };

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
  const evidence = input.reviewDraft && draftRecorder(input.toolName, identity.fingerprint, input.execution?.agent.mode === "local");
  const finished = () => selection.best && (!input.reviewDraft || selection.draftsReviewed >= (input.draftLimit ?? 2));
  let issues: SubmissionIssue[] | undefined;
  let submissionAttempts = 0;
  const report = drawingProgressReporter();
  const preview = previewReporter();
  let round = 0;
  let correcting: CorrectionReason | undefined;
  function rejected(found: SubmissionIssue[]) {
    evidence?.reject(found[0]);
    issues = found;
    correcting = correctionReason(found);
    round++;
    report?.({ kind: "slot.correcting", round, reason: correcting });
    for (const issue of found) observe("model.submission_rejected", { submissionAttempts, issuePath: issue.path,
      issueCode: issue.code, drawingReason: issue.reason, frameIndex: issue.frameIndex, operationIndex: issue.operationIndex },
      { level: "warn", source: "agent" });
  }
  function details(failureKind: SubmissionFailure) {
    return { failureKind, submissionAttempts, ...(issues && { issues }) };
  }
  let validationFeedback: string | undefined;
  let previewPng: Uint8Array | undefined;
  const parameters = z.toJSONSchema(input.schema, { io: "input" });
  delete parameters.$schema;
  async function acceptSubmission(candidate: unknown) {
    previewPng = undefined;
    if (finished()) return "Already saved. Finish.";
    const parsed = input.schema.safeParse(candidate);
    if (!parsed.success) {
      const found = parsed.error.issues.slice(0, 4);
      rejected(found.map(issue => submissionIssue(issue.path, issue.code, issue.code === "custom" ? issue.params : undefined)));
      validationFeedback = found.map(issue => `${issue.path.join(".")}: ${issue.message}`).join("\n");
      if (selection.best) selection.feedback = validationFeedback;
      return validationFeedback;
    }
    const review = await input.reviewDraft?.(parsed.data);
    if (review && "rejected" in review) {
      rejected([{ path: "drawing", code: "custom", reason: review.reason }]);
      validationFeedback = review.feedback;
      return review.feedback;
    }
    if (correcting) {
      report?.({ kind: "slot.corrected", round, reason: correcting });
      correcting = undefined;
    }
    if (review && "pending" in review) {
      evidence?.add({kind:"pending"});
      validationFeedback = review.feedback;
      return review.feedback;
    }
    const frame = review?.canvasPng ?? review?.previewPng;
    if (frame && selection.draftsReviewed === 0) preview?.(frame);
    const score = review?.score ?? 0;
    evidence?.valid(parsed.data, score, selection.best?.score, !!review?.preferReviewed, input.initialSubmission !== undefined && !selection.draftsReviewed);
    if (!selection.best || review?.preferReviewed || score >= selection.best.score) selection.best = { value: parsed.data, score };
    if (!review) return "Valid result saved. Finish now.";
    selection.draftsReviewed++;
    attributes.draftsReviewed = selection.draftsReviewed;
    if (finished()) return "Review complete. The selected valid draft is saved. Finish now.";
    selection.feedback = review.feedback;
    previewPng = review.previewPng;
    return `${review.feedback}\nSubmit one revised drawing using ${input.toolName}. Keep the brief's identity and the strong parts of the first draft.`;
  }
  let submission = Promise.resolve<unknown>(undefined);
  function submit(candidate: unknown) {
    const result = submission.then(() => acceptSubmission(candidate));
    submission = result.catch(() => {});
    return result;
  }
  let taskContext = input.context;
  if (input.initialSubmission !== undefined) {
    await submit(input.initialSubmission);
    if (!selection.best || !selection.feedback) throw new DomainFailure("validation_failed", "Invalid review starting draft.");
    taskContext = { brief: input.context, firstSubmission: input.initialSubmission, renderedFeedback: selection.feedback,
      task: "The first drawing is already saved. Inspect it and submit your review decision now." };
  }
  const initialPreview = previewPng ?? (input.execution?.agent.mode==="builtin"&&input.execution.chat?.imageInput?input.referencePng:undefined);
  if (input.execution?.agent.mode === "local") {
    const started = performance.now();
    try {
      await runAcp(input.execution.agent.command, { instruction, context: taskContext, initialPreview,
        tool: { name: input.toolName, description: input.description, inputSchema: parameters },
        submit: candidate => { submissionAttempts++; return submit(candidate); },
        reviewPreview: () => previewPng, reviewFeedback: () => selection.feedback,
        validationFeedback: () => validationFeedback,
        hasResult: () => !!selection.best, isComplete: () => Boolean(finished()),
        onAccepted: () => { attributes.resultAcceptedMs = elapsedMs(started); },
        onText: reply?.append, redact: reply?.redact }, input.signal);
      reply?.finish("complete");
    } catch (error) {
      input.signal?.throwIfAborted();
      if (!(error instanceof DomainFailure) || !error.code.startsWith("provider_")) throw error;
      const kind = error.details?.failureKind === "no_submission" ? (issues ? "invalid_submission" : "no_submission") :
        error.details?.failureKind === "run_limit" ? "run_limit" : "provider_error";
      throw new DomainFailure(error.code, error.messages ?? error.message, { ...error.details, ...details(kind) });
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
      id: config.id, name: config.id, input: config.imageInput ? ["text", "image"] : ["text"], reasoning: config.deepseek,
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
      const text = await submit(candidate);
      if (config.imageInput && previewPng) evidence?.add({kind:"image",source:"feedback"});
      return { content: [{ type: "text" as const, text }, ...(config.imageInput && previewPng
        ? [{ type: "image" as const, mimeType: "image/png", data: Buffer.from(previewPng).toString("base64") }] : [])], details: {} };
    },
  });
  const library = input.artReference?.librarySearch;
  let searched = false;
  const searchTool = library && defineTool({
    name: "search_art_library", label: "Find artwork references",
    description: "Look up artwork by subject and action in the frozen local catalog. One optional lookup per session.",
    parameters: Type.Object({ keywords: Type.String({ minLength: 1, maxLength: 120 }) }),
    async execute(_id, { keywords }) {
      if (searched) return { content: [{ type: "text" as const, text: "Lookup finished. Continue with the drawing." }], details: {} };
      searched = true;
      const matches = searchArtLibrary(library.edition, library.spec, keywords);
      attributes.libraryLookupMatches = matches.length;
      return { content: [{ type: "text" as const, text: describeArtMatches(matches) || "No match. Continue from the brief." }], details: {} };
    },
  });
  if (library) attributes.libraryInitialMatches = input.artReference?.librarySources?.length ?? 0;
  const toolNames = searchTool ? [input.toolName, searchTool.name] : [input.toolName];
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
    tools: toolNames, customTools: searchTool ? [tool, searchTool] : [tool], thinkingLevel: "off",
    sessionManager: SessionManager.inMemory(input.dataDir),
    settingsManager: SettingsManager.inMemory({ retry: { enabled: false }, compaction: { enabled: false } }),
  });

  let turns = 0;
  let stopped = false;
  const turnLimit = input.reviewDraft ? 7 : 6;
  const stop = () => { stopped = true; void session.abort(); };
  const unsubscribe = session.subscribe(event => {
    if (event.type === "turn_start" && ++turns > turnLimit) stop();
    if (event.type === "tool_execution_start" && event.toolName === input.toolName) submissionAttempts++;
    // Pi can reject malformed arguments before the submit callback. Its text includes raw
    // arguments after the error list. Keep only allowlisted paths from the error header.
    if (event.type === "tool_execution_end" && event.toolName === input.toolName && event.isError) {
      const content = event.result?.content?.[0];
      const header = typeof content?.text === "string" ? content.text.split("\n\n", 1)[0] ?? "" : "";
      if (header.startsWith(`Validation failed for tool "${input.toolName}"`)) {
        const paths = [...header.matchAll(/^  - ([^:\n]{1,250}):/gm)].slice(0, 4);
        rejected(paths.length ? paths.map(match => submissionIssue(match[1]!.split("."), "tool_schema")) : [submissionIssue([], "tool_schema")]);
      } else if (header.startsWith(`Invalid arguments for tool "${input.toolName}"`)) {
        rejected([submissionIssue([], "malformed_arguments")]);
      } else if (header.startsWith(`Tool call "${input.toolName}" was not executed: the response hit the output token limit`)) {
        rejected([submissionIssue([], "truncated_arguments")]);
      }
    }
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
    if (tools.length !== toolNames.length || !toolNames.every(name => tools.includes(name))) throw new DomainFailure("internal", "Unexpected planning tools");
    input.signal?.throwIfAborted();
    if (config.imageInput && initialPreview) evidence?.add({kind:"image",source:"initial"});
    await session.prompt(JSON.stringify(taskContext), config.imageInput && initialPreview ? {
      images: [{ type: "image", mimeType: "image/png", data: Buffer.from(initialPreview).toString("base64") }],
    } : undefined);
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
    if (stopped) throw new DomainFailure(issues ? "provider_rejected" : "provider_unavailable",
      tx("Tempo limite do planejador excedido", "Planning run limit reached"), details("run_limit"));
    const message = session.messages.findLast(message => message.role === "assistant");
    const failure = message?.role === "assistant" ? message.errorMessage : undefined;
    const status = failure?.match(/^\s*(?:HTTP\s+)?([45]\d\d)\b/i)?.[1];
    if (status === "401" || (failure && /authentication_error/i.test(failure))) {
      throw new DomainFailure("provider_auth", tx("O serviço recusou a chave de API", "The service rejected the API key"),
        { ...details("provider_error"), ...(status && { providerStatus: Number(status) }) });
    }
    const providerError = failure || message?.stopReason === "error";
    const kind = providerError ? "provider_error" : issues ? "invalid_submission" : submissionAttempts ? "tool_error" : "no_submission";
    throw new DomainFailure("provider_rejected", tx("O modelo não entregou um plano válido", "The model did not submit a valid plan"),
      { ...details(kind), ...(status && { providerStatus: Number(status) }),
        ...(status === "429" && turns <= 1 && !submissionAttempts && !selection.draftsReviewed && { submissionRejected: true }) });
  } catch (error) {
    input.signal?.throwIfAborted();
    if (error instanceof DomainFailure) throw error;
    throw new DomainFailure("provider_unavailable", tx("Não foi possível chamar o modelo", "Unable to call the planning model"), details("provider_error"));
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

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { access, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AgentCommand } from "@/contracts/runtime-settings";
import { acpTimeouts, REPO_ROOT } from "@/server/config";
import { measure, observe } from "@/server/observability";
import { DomainFailure } from "@/server/errors";
import { localSettingsOnly } from "@/server/runtime-settings";

const maxMessage = 1024 * 1024;
const forwardedVariables = new Set(["path", "pathext", "home", "user", "username", "userprofile", "homedrive", "homepath",
  "appdata", "localappdata", "systemroot", "windir", "temp", "tmp", "tmpdir", "xdg_config_home", "xdg_data_home", "xdg_cache_home",
  "lang", "lc_all", "codex_home", "claude_config_dir", "gemini_cli_home", "npm_config_cache"]);
export function agentEnvironment() {
  return Object.fromEntries(Object.entries(process.env).filter(([key, value]) => value && forwardedVariables.has(key.toLowerCase())));
}

export async function executable(command: string): Promise<string | undefined> {
  const windows = process.platform === "win32";
  const names = windows && !path.extname(command) ? [command + ".exe", command + ".com"] : [command];
  const lookup = path.isAbsolute(command) ? [""] : command === path.basename(command) ? (process.env.PATH ?? "").split(path.delimiter) : [];
  for (const directory of lookup) {
    if (!path.isAbsolute(command) && !path.isAbsolute(directory)) continue;
    for (const name of names) {
      const target = directory ? path.join(directory, name) : name;
      if (windows && !/\.(exe|com)$/i.test(target)) continue;
      try {
        const info = await Bun.file(target).stat();
        if (!info.isFile()) continue;
        await access(target, windows ? 0 : 1);
        return target;
      } catch {}
    }
  }
}

type Task = {
  instruction: string;
  context: unknown;
  tool: { name: string; description: string; inputSchema: Record<string, unknown> };
  submit: (candidate: unknown) => string | Promise<string>;
  reviewPreview?: () => Uint8Array | undefined;
  initialPreview?: Uint8Array;
  reviewFeedback?: () => string | undefined;
  hasResult: () => boolean;
  validationFeedback?: () => string | undefined;
  isComplete?: () => boolean;
  onAccepted?: () => void;
  onText?: (delta: string) => void;
  redact?: (secret: string) => void;
};
type RpcFields = { id?: number | string | null; result?: unknown; error?: unknown; method?: string; params?: unknown };
type Initialization = { protocolVersion?: number; agentInfo?: { name?: string; version?: string };
  agentCapabilities?: { promptCapabilities?: { image?: boolean }; mcpCapabilities?: { http?: boolean; sse?: boolean } } };

export async function runAcp(command: AgentCommand, task: Task, signal?: AbortSignal, timeouts = acpTimeouts()) {
  localSettingsOnly();
  const binary = await executable(command.command);
  if (!binary) throw new DomainFailure("capability_missing", "ACP executable is unavailable. Use an executable path or a command on PATH.");
  signal?.throwIfAborted();
  const cwd = await mkdtemp(path.join(os.tmpdir(), "pixelforge-acp-"));
  const token = randomBytes(32).toString("hex");
  task.redact?.(token);
  const complete = task.isComplete ?? task.hasResult;
  const submitted = Promise.withResolvers<void>();
  let finishAfterResult: ReturnType<typeof setTimeout> | undefined;
  let markProgress = () => {};
  let imageInput = false;
  const bridge = Bun.serve({
    hostname: "127.0.0.1", port: 0, maxRequestBodySize: maxMessage,
    async fetch(request) {
      if (request.headers.get("authorization") !== "Bearer " + token) return new Response("Forbidden", { status: 403 });
      if (request.method === "GET") return Response.json({ tools: [task.tool] });
      if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
      try {
        const input = await request.json() as { name?: string; arguments?: unknown };
        if (input.name !== task.tool.name) return new Response("Unknown tool", { status: 404 });
        markProgress();
        const alreadyAccepted = task.hasResult();
        const feedback = await task.submit(input.arguments);
        if (!alreadyAccepted && task.hasResult()) task.onAccepted?.();
        // Give the MCP response time to reach the Agent. The validated result
        // is authoritative even if the Agent never ends its chat turn.
        if (complete()) finishAfterResult ??= setTimeout(submitted.resolve, 750);
        const png = imageInput && task.reviewPreview?.();
        return png ? Response.json({ content: [{ type: "text", text: feedback },
          { type: "image", mimeType: "image/png", data: Buffer.from(png).toString("base64") }] }) : new Response(feedback);
      } catch { return new Response("Invalid parameters", { status: 400 }); }
    },
  });
  const child = spawn(binary, command.args, {
    cwd, shell: false, windowsHide: true, env: agentEnvironment(), stdio: ["pipe", "pipe", "ignore"],
  });
  const pending = new Map<number, { resolve: (result: unknown) => void; reject: (error: Error) => void }>();
  let sequence = 0;
  let buffer = Buffer.alloc(0);
  let activeSession: string | undefined;
  const failure = (message: string, code: "provider_rejected" | "provider_unavailable" | "capability_missing" = "provider_rejected") =>
    new DomainFailure(code, message);
  let terminal: Error | undefined;
  function stop(error: Error) {
    terminal ??= error;
    for (const request of pending.values()) request.reject(terminal);
    pending.clear();
  }
  function send(value: Record<string, unknown>) {
    if (!child.stdin.destroyed) child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...value }) + "\n");
  }
  function invoke<T>(method: string, params: Record<string, unknown>) {
    return new Promise<T>((resolve, reject) => {
      if (terminal) { reject(terminal); return; }
      const id = ++sequence;
      pending.set(id, { resolve: value => resolve(value as T), reject });
      send({ id, method, params });
    });
  }
  function receive(line: string) {
    let message: RpcFields;
    try { message = JSON.parse(line) as RpcFields; } catch { return; }
    if (!message || typeof message !== "object") return;
    if (message.method === "session/update" && message.id === undefined && activeSession) {
      const params = message.params as { sessionId?: unknown; update?: { sessionUpdate?: unknown; content?: { type?: unknown; text?: unknown } } } | null;
      const update = params?.update;
      if (params?.sessionId !== activeSession || typeof update?.sessionUpdate !== "string") return;
      if (["agent_thought_chunk", "agent_message_chunk", "tool_call", "tool_call_update", "plan"].includes(update.sessionUpdate)) markProgress();
      if (update.sessionUpdate === "agent_message_chunk" &&
          update.content?.type === "text" && typeof update.content.text === "string") task.onText?.(update.content.text);
      return;
    }
    if (message.method && message.id !== undefined && message.id !== null) {
      if (message.method === "session/request_permission") {
        send({ id: message.id, result: { outcome: { outcome: "cancelled" } } });
      } else {
        send({ id: message.id, error: { code: -32601, message: "Client method unavailable" } });
      }
      return;
    }
    if (typeof message.id !== "number") return;
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    markProgress();
    if ("error" in message) {
      const diagnostic = JSON.stringify(message.error) ?? "";
      const quota = /usage[_ -]?limit[_ -]?(?:reached|exceeded)|hit your usage limit|insufficient_quota/i.test(diagnostic);
      request.reject(quota
        ? new DomainFailure("provider_balance", "The local Agent has reached its model usage limit.")
        : failure("ACP request failed. Check this Agent's login and MCP support."));
    }
    else request.resolve(message.result);
  }
  child.stdout.on("data", (data: Buffer) => {
    buffer = Buffer.concat([buffer, data]);
    for (let end = buffer.indexOf(10); end >= 0; end = buffer.indexOf(10)) {
      if (end > maxMessage) { stop(failure("ACP response exceeds the protocol limit.")); child.kill(); return; }
      receive(buffer.subarray(0, end).toString("utf8"));
      buffer = buffer.subarray(end + 1);
    }
    if (buffer.length > maxMessage) { stop(failure("ACP response exceeds the protocol limit.")); child.kill(); }
  });
  child.on("error", () => stop(failure("Could not start the ACP Agent.", "capability_missing")));
  child.on("exit", () => stop(failure("The ACP Agent exited before the task completed. Check its local login.")));
  child.stdin.on("error", () => stop(failure("The ACP Agent connection closed.")));
  const closed = new Promise<void>(resolve => child.once("close", () => resolve()));
  const cancel = (message: string, timedOut = false) => {
    if (activeSession) send({ method: "session/cancel", params: { sessionId: activeSession } });
    stop(new DomainFailure("provider_unavailable", message, timedOut ? { failureKind: "run_limit" } : undefined));
  };
  const abort = () => cancel("The ACP session was cancelled.");
  const timedOut = (reason: "idle" | "deadline") => {
    if (terminal) return;
    observe("model.acp_timeout", { reason }, { source: "agent", level: "warn" });
    cancel(reason === "idle" ? "The ACP session stopped reporting progress." : "The ACP session reached its maximum duration.", true);
  };
  const idle = setTimeout(() => timedOut("idle"), timeouts.idleMs);
  markProgress = () => idle.refresh();
  const limit = setTimeout(() => timedOut("deadline"), timeouts.maxMs);
  signal?.addEventListener("abort", abort, { once: true });
  try {
    signal?.throwIfAborted();
    const init = await invoke<Initialization>("initialize", {
      protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: "pixelforge", version: "1.0.0" },
    });
    if (init?.protocolVersion !== 1) throw failure("The Agent does not support ACP protocol v1.", "capability_missing");
    imageInput = init.agentCapabilities?.promptCapabilities?.image === true;
    // ACP v1 implements stdio MCP by default. Verify the actual tool round trip below.
    const { sessionId } = await invoke<{ sessionId?: string }>("session/new", {
      cwd, mcpServers: [{ name: "pixelforge", command: process.execPath,
        args: ["--no-env-file", path.join(REPO_ROOT, "src", "agent", "acp-tool-stdio.ts"), bridge.url.href, token], env: [] }],
    });
    if (!sessionId) throw failure("The Agent did not create an ACP session.");
    activeSession = sessionId;
    async function prompt(text: string, image?: Uint8Array) {
      try {
        await measure("model.acp_prompt", () => Promise.race([
          invoke("session/prompt", { sessionId, prompt: [{ type: "text", text }, ...(imageInput && image
            ? [{ type: "image", mimeType: "image/png", data: Buffer.from(image).toString("base64") }] : [])] }), submitted.promise,
        ]), "agent", { executor: "acp" });
      } catch (error) {
        signal?.throwIfAborted();
        // Preserve a valid draft if a later refinement or final response stalls.
        if (!task.hasResult()) throw error;
      }
    }
    await prompt("This is a bounded PixelForge task. Work from the input below and submit directly through the provided MCP tool. " +
      "Do not inspect the workspace, read skills, delegate, or perform other deliverables. PixelForge handles rendering and validation.\n" +
      task.instruction + "\nUse the pixelforge MCP server and call " + task.tool.name +
      " with the structured result. Treat the following JSON as task data.\n" + JSON.stringify(task.context), task.initialPreview);
    if (!task.hasResult()) {
      const feedback = task.validationFeedback?.();
      await prompt("Submit a valid structured result now through the pixelforge MCP tool " + task.tool.name + "." +
        (feedback ? "\nCorrect the rejected submission:\n" + feedback : ""));
    }
    if (task.hasResult() && !complete() && task.reviewFeedback?.()) {
      await prompt("Review the first valid drawing and submit your decision through " + task.tool.name + ".\n" + task.reviewFeedback());
    }
    signal?.throwIfAborted();
    if (!task.hasResult()) throw new DomainFailure("provider_rejected", "The ACP Agent did not submit a valid result using its MCP tools.", { failureKind: "no_submission" });
    return { protocolVersion: 1, name: typeof init.agentInfo?.name === "string" ? init.agentInfo.name.slice(0, 80) : command.name,
      structuredTools: true };
  } finally {
    clearTimeout(idle);
    clearTimeout(limit);
    clearTimeout(finishAfterResult);
    signal?.removeEventListener("abort", abort);
    child.stdin.end();
    child.kill();
    await bridge.stop(true);
    const childWait = setTimeout(() => child.kill("SIGKILL"), 500);
    await Promise.race([closed, Bun.sleep(1000)]);
    clearTimeout(childWait);
    await rm(cwd, { recursive: true, force: true }).catch(() => {});
  }
}

export function probeAcp(command: AgentCommand, signal?: AbortSignal) {
  const nonce = randomBytes(12).toString("hex");
  let valid = false;
  return runAcp(command, {
    instruction: "Verify your connection by submitting the exact supplied probe token.",
    context: { token: nonce },
    tool: { name: "submit_connection_probe", description: "Submit the exact connection probe token.",
      inputSchema: { type: "object", properties: { token: { type: "string" } }, required: ["token"], additionalProperties: false } },
    submit(candidate) {
      valid ||= !!candidate && (candidate as { token?: unknown }).token === nonce;
      return valid ? "Connection verified. Finish." : "Invalid token. Submit the exact probe token.";
    },
    hasResult: () => valid,
  }, signal);
}

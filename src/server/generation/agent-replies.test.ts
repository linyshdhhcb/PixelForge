import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { buildApi } from "../api";
import { makeTestStudio } from "../testing";
import { createProject } from "../catalog/catalog";
import { withObservationFields, runObserved } from "../observability";
import { modelReplyRecorder, readAgentReplies, withAgentReplyScope } from "./agent-replies";

const structured = { summary: "A silver lantern", assets: [{
  key: "lantern", name: "Silver lantern", profile: "prop", size: 32, description: "A square silver lantern",
}] };

test("streams Pi assistant text before the plan finishes and redacts a split credential", async () => {
  const studio = makeTestStudio();
  const app = buildApi(studio);
  const gate = Promise.withResolvers<void>();
  const credential = "test-model-credential";
  const encoder = new TextEncoder();
  const service = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
    const request = await req.json() as { messages: { role: string }[] };
    const called = request.messages.some(message => message.role === "tool");
    return new Response(new ReadableStream({
      async start(stream) {
        const chunk = (delta: object, finish_reason: string | null = null) => stream.enqueue(encoder.encode("data: " + JSON.stringify({
          id: "chat-test", object: "chat.completion.chunk", model: "reply-test",
          choices: [{ index: 0, delta, finish_reason }],
        }) + "\n\n"));
        chunk({ role: "assistant" });
        if (called) {
          chunk({ content: "Scope is ready." });
          chunk({}, "stop");
        } else {
          chunk({ reasoning_content: "PRIVATE-THOUGHT" });
          chunk({ content: "I will draw a lantern. test-model-" });
          await gate.promise;
          chunk({ content: "credential. I will keep the edges crisp." });
          chunk({ tool_calls: [{ index: 0, id: "tool-1", type: "function", function: {
            name: "submit_asset_intent", arguments: JSON.stringify(structured),
          } }] });
          chunk({}, "tool_calls");
        }
        stream.enqueue(encoder.encode("data: [DONE]\n\n"));
        stream.close();
      },
    }), { headers: { "content-type": "text/event-stream" } });
  } });

  let planning: PromiseLike<unknown> | undefined;
  try {
    const settings = await app.inject({ method: "PUT", url: "/api/v1/settings", payload: { revision: null,
      chat: { provider: "Local test", baseUrl: service.url.href + "v1", modelId: "reply-test", apiKey: credential } } });
    expect(settings.statusCode).toBe(200);
    const create = async () => (await app.inject({ method: "POST", url: "/api/v1/projects", payload: { name: "Reply test" } })).json().project.id as string;
    const project = await create();
    const foreign = await create();
    const activity = randomUUID();
    const planRequest = app.inject({ method: "POST", url: `/api/v1/projects/${project}/generation/asset-plans`,
      headers: { "x-pixelforge-planning-activity": activity }, payload: { prompt: "Draw a lantern", locale: "en" } }).then(result => result);
    planning = planRequest;
    const replyUrl = (id: string) => `/api/v1/projects/${id}/generation/workspace-replies?planningActivityId=${activity}`;
    let raw = "";
    for (let attempt = 0; attempt < 60; attempt++) {
      raw = (await app.inject(replyUrl(project))).body;
      if (raw.includes("I will draw a lantern.")) break;
      await Bun.sleep(30);
    }
    expect(JSON.parse(raw).replies).toMatchObject([{ text: "I will draw a lantern. ", status: "streaming", backend: "pi" }]);
    expect((await app.inject(replyUrl(foreign))).json().replies).toEqual([]);
    gate.resolve();
    const result = await planRequest;
    expect(result.statusCode).toBe(201);
    const output = await app.inject(`/api/v1/projects/${project}/generation/workspace-replies?planId=${result.json().planId}`);
    expect(output.json().replies).toContainEqual(expect.objectContaining({
      text: "I will draw a lantern. [redacted]. I will keep the edges crisp.", status: "complete",
    }));
    expect(output.body).not.toContain(credential);
    expect(output.body).not.toContain("PRIVATE-THOUGHT");
    expect(output.body).not.toContain("submit_asset_intent");
    expect(JSON.stringify(studio.telemetry.list({ limit: 100 }).entries)).not.toContain("I will draw a lantern.");
  } finally {
    gate.resolve();
    await planning?.then(() => undefined, () => undefined);
    await service.stop(true);
    await app.close();
    studio.cleanup();
  }
}, 20_000);

test("ACP replies include only text notifications from the active session", async () => {
  const studio = makeTestStudio();
  const app = buildApi(studio);
  try {
    const agent = { mode: "local", command: { name: "ACP reply test", command: process.execPath,
      args: ["--no-env-file", path.resolve("src/agent/fixtures/acp-probe.ts"), "--stream-replies"] } };
    expect((await app.inject({ method: "PUT", url: "/api/v1/settings", payload: { revision: null, agent } })).statusCode).toBe(200);
    const project = (await app.inject({ method: "POST", url: "/api/v1/projects", payload: { name: "ACP replies" } })).json().project.id;
    const url = `/api/v1/projects/${project}/generation`;
    const response = await app.inject({ method: "POST", url: url + "/asset-plans", payload: { prompt: "Draw an original lantern", locale: "en" } });
    expect(response.statusCode).toBe(201);
    const output = await app.inject(url + "/workspace-replies?planId=" + response.json().planId);
    expect(output.json().replies).toMatchObject([{ text: "I will design a lantern.", backend: "acp", status: "complete" }]);
    expect(output.body).not.toContain("PRIVATE-THOUGHT");
    expect(output.body).not.toContain("OTHER-SESSION");
  } finally {
    await app.close();
    studio.cleanup();
  }
}, 20_000);

test("a stale Worker attempt cannot append to its production reply", async () => {
  const studio = makeTestStudio();
  try {
    const project = createProject(studio.db, studio.clock, { name: "Reply lease" });
    const planId = "apn_reply_test";
    const { job } = studio.queue.enqueue({ projectId: project.id, kind: "generation", request: { planId }, idempotencyKey: "reply-a" });
    const claimed = studio.queue.claim("worker-reply-a")!;
    await runObserved(studio.telemetry, "worker", { projectId: project.id, jobId: job.id }, () =>
      withObservationFields({ slotId: "lantern:default" }, () => withAgentReplyScope({
        db: studio.db, clock: studio.clock, projectId: project.id, planId, attempt: claimed.attempt,
      }, async () => {
        const reply = modelReplyRecorder("pi")!;
        reply.append("Starting a lantern.");
        const snapshot = () => readAgentReplies(studio.db, studio.clock, project.id, { runId: job.id });
        expect(snapshot().replies).toMatchObject([{ text: "Starting a lantern.", status: "streaming", slotId: "lantern:default" }]);
        studio.clock.advance(31_000);
        expect(studio.queue.claim("worker-reply-b")?.job.id).toBe(job.id);
        reply.append(" Stale update.");
        reply.finish("complete");
        expect(snapshot().replies).toMatchObject([{ text: "Starting a lantern.", status: "interrupted" }]);
      })));
  } finally {
    studio.cleanup();
  }
});

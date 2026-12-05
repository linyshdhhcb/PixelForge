import { expect, test } from "bun:test";
import sharp from "sharp";
import { readPngInfo } from "@/lib/media/png";
import { buildApi } from "./api";
import { makeTestStudio } from "./testing";

test("keeps provider keys secret and uses a frozen Image configuration through delivery", async () => {
  const studio = makeTestStudio();
  const app = buildApi(studio);
  const secret = "image-test-credential-5999";
  const rgba = Buffer.from([255, 0, 0, 255, 65, 0, 0, 255, 32, 0, 180, 255, 0, 0, 0, 0]);
  const image = await sharp(rgba, { raw: { width: 2, height: 2, channels: 4 } }).png().toBuffer();
  const calls: string[] = [];
  const service = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    async fetch(request) {
      if (request.headers.get("authorization") !== "Bearer " + secret) return new Response(null, { status: 401 });
      if (new URL(request.url).pathname === "/v1/models") return Response.json({ data: [{ id: "bitmap-v1" }] });
      if (new URL(request.url).pathname !== "/v1/images/generations") return new Response(null, { status: 404 });
      const body = await request.json() as { model: string; prompt: string };
      calls.push(body.model);
      return Response.json({ data: [{ b64_json: image.toString("base64") }] });
    },
  });
  const input = { provider: "Image compatible", modelId: "bitmap-v1", baseUrl: service.url.href + "v1" };
  const settings = "/api/v1/settings";
  try {
    const saved = await app.inject({ method: "PUT", url: settings, payload: { revision: null, image: { ...input, apiKey: secret } } });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().image).toEqual({ ...input, source: "saved", hasKey: true });
    expect(saved.body).not.toContain(secret);
    expect(JSON.stringify(studio.db.all("SELECT payload FROM runtime_configurations"))).not.toContain(secret);
    expect((await app.inject({ method: "GET", url: settings, headers: { "x-pixelforge-public-proxy": "1" } })).statusCode).toBe(422);
    expect((await app.inject({ method: "POST", url: settings + "/image/models", payload: { provider: input } })).json()).toEqual({ models: ["bitmap-v1"] });
    expect((await app.inject({ method: "POST", url: settings + "/image/test" })).json()).toMatchObject({ ok: true });
    const { project } = (await app.inject({ method: "POST", url: "/api/v1/projects", payload: { name: "Bitmap QA" } })).json();
    const base = "/api/v1/projects/" + project.id;
    const spec = { prompt: "Static pixel art chalice", locale: "en", productionMode: "image", intent: { summary: "Chalice", assets: [
      { key: "chalice", name: "Chalice", profile: "prop", description: "A red chalice with dark shading" },
      { key: "npc", name: "Courier", profile: "character", description: "A walking courier", directions: ["N"], actions: ["walk"] },
    ] } };
    const planned = await app.inject({ method: "POST", url: base + "/generation/asset-plans", payload: spec });
    expect(planned.statusCode).toBe(201);
    const { planId, plan } = planned.json();
    expect(plan.slots.find((slot: { id: string }) => slot.id.startsWith("npc:")).engine).toBeNull();
    const slot = plan.slots.find((value: { engine: unknown }) => value.engine);
    expect(slot.engine.id).toBe("image-provider");

    const replaced = await app.inject({ method: "PUT", url: settings, payload: { revision: saved.json().revision,
      image: { ...input, modelId: "bitmap-v2" } } });
    expect(replaced.statusCode).toBe(200);
    expect(replaced.json().image.hasKey).toBe(true);
    const submitted = await app.inject({ method: "POST", url: base + "/generation/asset-runs", headers: { "idempotency-key": "original-image" },
      payload: { planId, digest: plan.digest, slotIds: [slot.id] } });
    expect(submitted.statusCode).toBe(202);
    expect(await studio.runner().runOnce()).toBe(true);
    const result = (await app.inject(submitted.json().statusUrl)).json();
    expect(result.job).toMatchObject({ state: "succeeded" });
    const file = result.slots[0].artifact.fileId;
    const media = base + "/media/" + file;
    expect(readPngInfo((await app.inject(media)).rawPayload)).toMatchObject({ width: 32, height: 32 });
    expect((await app.inject(media + "/download?format=webp")).headers["content-type"]).toBe("image/webp");
    expect(calls).toEqual(["bitmap-v1", "bitmap-v1"]);
    const imageLogs = studio.telemetry.list({ limit: 50, source: "agent" }, project.id).entries;
    expect(imageLogs.find(event => event.name === "model.request")).toMatchObject({ traceId: planned.json().traceId,
      jobId: submitted.json().jobId, slotId: slot.id, durationMs: expect.any(Number),
      attributes: { executor: "image", modelFingerprint: expect.stringMatching(/^[0-9a-f]{64}$/), outcome: "ok" } });
    expect(JSON.stringify(imageLogs)).not.toContain(secret);
  } finally {
    await service.stop(true);
    await app.close();
    studio.cleanup();
  }
});

test("a manually configured ACP program can use one typed tool and receives no extra permissions", async () => {
  const studio = makeTestStudio();
  const app = buildApi(studio);
  const { default: path } = await import("node:path");
  const command = { name: "Custom off-Registry probe", command: process.execPath,
    args: ["--no-env-file", path.resolve("src/agent/fixtures/acp-probe.ts")] };
  try {
    const saved = await app.inject({ method: "PUT", url: "/api/v1/settings", payload: { revision: null, agent: { mode: "local", command } } });
    expect(saved.json().agent).toEqual({ mode: "local", command });
    const probe = await app.inject({ method: "POST", url: "/api/v1/settings/agents/test", payload: command });
    expect(probe.statusCode).toBe(200);
    expect(probe.json()).toMatchObject({ protocolVersion: 1, name: "Manual regression adapter", structuredTools: true });
    const logs = studio.telemetry.list({ limit: 20 }).entries;
    expect(logs.find(event => event.name === "agent.probe")).toMatchObject({
      traceId: probe.headers["x-pixelforge-trace-id"], attributes: { executor: "acp", outcome: "ok" },
    });
    expect(JSON.stringify(logs)).not.toContain(command.command);
  } finally { await app.close(); studio.cleanup(); }
}, 15_000);

test("an accepted ACP tool result completes even when the Agent never ends its prompt", async () => {
  const studio = makeTestStudio();
  const app = buildApi(studio);
  const { default: path } = await import("node:path");
  try {
    const result = await app.inject({ method: "POST", url: "/api/v1/settings/agents/test", payload: {
      name: "ACP fixture with a stalled turn", command: process.execPath,
      args: ["--no-env-file", path.resolve("src/agent/fixtures/acp-probe.ts"), "--hang-after-result"],
    } });
    expect(result.statusCode).toBe(200);
    expect(result.json()).toMatchObject({ structuredTools: true });
  } finally { await app.close(); studio.cleanup(); }
}, 15_000);

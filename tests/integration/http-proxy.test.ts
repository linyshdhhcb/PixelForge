import { expect, test } from "bun:test";
import { POST } from "../../web/app/api/v1/[...path]/route";
import { workspaceActivity } from "../../web/app/api/v1/[...path]/workspace-activity";

test("workspace events coalesce repeated snapshots and frame changed JSON as a single data line", async () => {
  let reads = 0;
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch() {
    reads++;
    if (reads > 3) return new Response(null, { status: 503 });
    return new Response(JSON.stringify({ running: true, label: reads < 3 ? "a" : "b\ndata: c" }, null, 2));
  } });
  try {
    const response = await workspaceActivity(server.url, new Headers(), AbortSignal.timeout(5000), 10);
    expect(await response.text()).toBe('data: {"running":true,"label":"a"}\n\ndata: {"running":true,"label":"b\\ndata: c"}\n\n');
    expect(reads).toBe(4);
  } finally { server.stop(true); }
});

test("proxy sends the exact request bytes while rejecting oversized and cross-origin writes locally", async () => {
  const bodies: string[] = [];
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    bodies.push(await request.text());
    return Response.json({ ok: true });
  } });
  const previous = process.env.PIXELFORGE_API_ORIGIN;
  const web = process.env.PIXELFORGE_WEB_ORIGIN;
  const token = process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN;
  process.env.PIXELFORGE_API_ORIGIN = server.url.origin;
  delete process.env.PIXELFORGE_WEB_ORIGIN;
  delete process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN;
  try {
    const send = (body: string, origin = "http://localhost", path = ["projects"]) => POST(new Request("http://localhost/api/v1/"+path.join("/"), {
      method: "POST", body, headers: { host: "localhost", origin, "content-type": "application/json" },
    }), { params: Promise.resolve({ path }) });
    const body = JSON.stringify({ name: "铜灯" });
    expect((await send(body)).status).toBe(200);
    expect((await send(body, "https://invalid.example")).status).toBe(403);
    expect((await send("a".repeat(1024 * 1024 + 1))).status).toBe(413);
    const project = ["projects","prj_local","assets","asset_local","pixel-project"];
    const large = JSON.stringify({document:"a".repeat(1024*1024)});
    expect((await send(large,undefined,project)).status).toBe(200);
    expect((await send(large,"https://invalid.example",project)).status).toBe(403);
    expect((await send(large,undefined,[...project.slice(0,-1),"revision-imports"])).status).toBe(413);
    const candidates=[...project.slice(0,-1),"pixel-candidates"];
    expect((await send(large,undefined,candidates)).status).toBe(200);
    expect((await send(large,"https://invalid.example",candidates)).status).toBe(403);
    expect(bodies).toEqual([body,large,large]);
  } finally {
    for (const [key, value] of Object.entries({ PIXELFORGE_API_ORIGIN: previous, PIXELFORGE_WEB_ORIGIN: web, PIXELFORGE_LOCAL_ACCESS_TOKEN: token })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    server.stop(true);
  }
});

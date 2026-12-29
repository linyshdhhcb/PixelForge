// Optional local test preload. Retain only route templates and status counts, never request data.
import { channel } from "node:diagnostics_channel";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import "fastify";
import type { FastifyInstance } from "fastify";
import "../offline-env";

const out = resolve(import.meta.dir, "../../artifacts/qa/performance");
mkdirSync(out, { recursive: true });
const file = resolve(out, "suite-coverage.json");
writeFileSync(file, "{}");
const routes = new Map<string, Record<number, number>>();
// Load Fastify up front so long suites retain its diagnostics channel before the first API test.
channel("fastify.initialization").subscribe(context => {
  const { fastify } = context as { fastify: FastifyInstance };
  fastify.addHook("onRoute", ({ method, url }) => {
    for (const verb of [method].flat()) {
      const key = verb + " " + url;
      if (verb !== "HEAD" && url.startsWith("/api/v1/") && !routes.has(key)) routes.set(key, {});
    }
  });
  fastify.addHook("onResponse", (req, reply, done) => {
    const counts = routes.get(req.method + " " + req.routeOptions.url);
    if (counts) {
      counts[reply.statusCode] = (counts[reply.statusCode] ?? 0) + 1;
    }
    done();
  });
  // Each in-process test app closes independently. The preload may outlive the first test file.
  fastify.addHook("onClose", async () => {
    if (routes.size) writeFileSync(file, JSON.stringify(Object.fromEntries([...routes].sort()), null, 2));
  });
});

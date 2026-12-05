import { expect, test } from "bun:test";
import type { Diagnostics, ObservationPage } from "@/contracts/observability";
import { buildApi } from "./api";
import { createProject } from "./catalog/catalog";
import { Db } from "./db/connection";
import { loadMigrations, migrate } from "./db/migrate";
import { Telemetry, newTraceId } from "./observability";
import { makeTestStudio } from "./testing";
import { iso } from "./util";

test("isolates projects, rejects public diagnostics, and paginates while new events are written", async () => {
  const studio = makeTestStudio();
  const app = buildApi(studio);
  try {
    const first = createProject(studio.db, studio.clock, { name: "First logs" });
    const other = createProject(studio.db, studio.clock, { name: "Second logs" });
    const traceId = newTraceId();
    const emit = (httpStatus: number, projectId = first.id) => studio.telemetry.write("api", "api.request", { traceId, projectId },
      { httpStatus, apiKey: "fixture-private-key", route: "https://provider.local/key", code: "private-value" }, "error", httpStatus);
    emit(401);
    emit(403);
    emit(500);
    emit(404, other.id);
    const base = "/api/v1/projects/" + first.id + "/logs";
    const page = (await app.inject(base + "?limit=2&source=api&level=error")).json<ObservationPage>();
    expect(page.entries.map(event => event.attributes.httpStatus)).toEqual([500, 403]);
    expect(page.entries[0]?.attributes).toEqual({ httpStatus: 500, code: "unknown" });
    emit(503);
    const older = (await app.inject(base + "?limit=2&before=" + page.nextBefore)).json<ObservationPage>();
    expect(older.entries.map(event => event.attributes.httpStatus)).toEqual([401]);
    expect((await app.inject(base + "?limit=101")).statusCode).toBe(400);
    const publicProxy = { "x-pixelforge-public-proxy": "1" };
    for (const url of [base, "/api/v1/diagnostics", "/api/v1/diagnostics/logs"]) {
      expect((await app.inject({ url, headers: publicProxy })).statusCode).toBe(403);
    }
    const runner = studio.runner();
    runner.registerHeartbeat(12);
    const diagnostics = (await app.inject("/api/v1/diagnostics")).json<Diagnostics>();
    expect(diagnostics.worker).toEqual({ active: 1, online: true });
    expect(diagnostics.signals).toEqual(["recent_failures"]);
    expect(diagnostics.recent.api).toMatchObject({ count: 5, p95Ms: 503 });
  } finally {
    await app.close();
    studio.cleanup();
  }
});

test("expires old telemetry and isolates a broken log sink from successful queue operations", async () => {
  const studio = makeTestStudio();
  const app = buildApi(studio);
  try {
    const telemetry = new Telemetry(studio.db, studio.clock, { days: 1, maxEvents: 2 });
    const fields = { traceId: newTraceId() };
    telemetry.write("system", "api.started", fields);
    studio.clock.advance(86_400_001);
    expect(telemetry.maintain(true)).toBe(1);
    for (let index = 0; index < 4; index++) telemetry.write("system", "api.started", fields, { port: index });
    expect(telemetry.maintain(true)).toBe(2);
    expect(telemetry.list({ limit: 50 }).entries.map(row => row.attributes.port)).toEqual([3, 2]);
    studio.db.exec("DROP TABLE observability_events");
    const project = createProject(studio.db, studio.clock, { name: "Sink failure" });
    const result = studio.queue.enqueue({ projectId: project.id, kind: "export", request: {}, idempotencyKey: "sink-failure" });
    expect(result.job.state).toBe("queued");
    expect((await app.inject("/api/v1/health")).statusCode).toBe(200);
  } finally {
    await app.close();
    studio.cleanup();
  }
});

test("backfills traces and safe workflow events from an existing database", () => {
  const studio = makeTestStudio();
  const old = new Db(":memory:");
  try {
    const migrations = loadMigrations();
    migrate(old, migrations.slice(0, -1));
    const project = createProject(old, studio.clock, { name: "Existing project" });
    const now = iso(studio.clock.now());
    old.run("INSERT INTO asset_plans (id, project_id, style_revision_id, locale, plan_json, created_at) VALUES ('apn_old', :project, :style, 'en', '{}', :now)",
      { project: project.id, style: project.activeStyleRevisionId, now });
    old.run("INSERT INTO jobs (id, project_id, kind, state, stage, idempotency_key, request_digest, request_json, max_attempts, next_run_at, created_at, updated_at) VALUES ('job_old', :project, 'generation', 'queued', 'prepare', 'old', lower(hex(randomblob(32))), :request, 3, :now, :now, :now)",
      { project: project.id, request: JSON.stringify({ planId: "apn_old" }), now });
    old.run("INSERT INTO asset_plan_events (job_id, kind, slot_id, details_json, created_at) VALUES ('job_old', 'slot.published', 'lamp:default', :details, :now)",
      { details: JSON.stringify({ private: "old-private-content" }), now });
    migrate(old);
    const plan = old.get<{ trace_id: string }>("SELECT trace_id FROM asset_plans");
    expect(plan?.trace_id).toMatch(/^[a-f0-9]{32}$/);
    const history = new Telemetry(old, studio.clock).list({ limit: 50 }, project.id).entries;
    expect(history).toMatchObject([{ traceId: plan?.trace_id, jobId: "job_old", planId: "apn_old",
      name: "slot.published", slotId: "lamp:default", attributes: { historical: true } }]);
    expect(JSON.stringify(history)).not.toContain("old-private-content");
  } finally {
    old.close();
    studio.cleanup();
  }
});

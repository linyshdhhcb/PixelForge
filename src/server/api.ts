import { registerReleaseRoutes } from "./api/routes/release";
import { starterRoutes } from "./starter/routes";
import Fastify from "fastify";
import { EXPORT_PROFILES } from "./export/profiles";
import { configureHttp, MAX_JSON_BYTES } from "./http";
import { health } from "./services";
import { loadMigrations } from "./db/migrate";
import type { Studio } from "./studio";
import { registerAssetRoutes } from "./api/routes/assets";
import { registerExportRoutes } from "./api/routes/exports";
import { registerGenerationRoutes } from "./api/routes/generation";
import { registerJobRoutes } from "./api/routes/jobs";
import { registerProjectRoutes } from "./api/routes/projects";
import { registerRigImportRoutes } from "./api/routes/rig-import";

import { observeHttp } from "./api/observability-hooks";
import { registerObservabilityRoutes } from "./api/routes/observability";
import { registerWorkspaceRoutes } from "./api/routes/project-workspace";
import { registerRuntimeSettingsRoutes } from "./api/routes/runtime-settings";

export function buildApi(studio: Studio, { logger = false }: { logger?: boolean } = {}) {
  const app = Fastify({ bodyLimit: MAX_JSON_BYTES, logger: false });
  if (logger) studio.telemetry.enableProcessLogging(studio.config.logDirectory, "api");
  observeHttp(app, studio);
  configureHttp(app);
  starterRoutes(app, studio);

  // Migration files ship with the process. Still verify the live schema and worker state on every poll.
  let definitions: ReturnType<typeof loadMigrations> | undefined;
  app.get("/api/v1/health", () => health(studio, definitions ??= loadMigrations()));
  app.get("/api/v1/export-profiles", () => ({ profiles: Object.values(EXPORT_PROFILES) }));

  registerProjectRoutes(app, studio);
  registerAssetRoutes(app, studio);
  registerRigImportRoutes(app, studio);
  registerGenerationRoutes(app, studio);
  registerWorkspaceRoutes(app, studio);
  registerReleaseRoutes(app, studio);
  registerJobRoutes(app, studio);
  registerExportRoutes(app, studio);
  registerRuntimeSettingsRoutes(app, studio);
  registerObservabilityRoutes(app, studio);

  return app;
}

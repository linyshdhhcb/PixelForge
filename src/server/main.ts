import { buildApi } from "./api";
import { errorCode, newTraceId } from "./observability";
import { openStudio } from "./studio";

const studio = openStudio();
const app = buildApi(studio, { logger: true });
const { telemetry } = studio;
const processTrace = { traceId: newTraceId() };
telemetry.maintain();
const maintenance = setInterval(() => telemetry.maintain(), 5_000);
maintenance.unref();

app.addHook("onClose", async () => {
  clearInterval(maintenance);
  telemetry.write("system", "api.stopped", processTrace);
  studio.db.close();
});

function shutdown() {
  void app.close().catch((error: unknown) => {
    telemetry.write("system", "api.listener_failed", processTrace, { code: errorCode(error) }, "error");
    process.exitCode = 1;
  });
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

try {
  await app.listen({ host: "127.0.0.1", port: Number(process.env.PORT ?? 3000) });
  const address = app.server.address();
  telemetry.write("system", "api.started", processTrace, { port: typeof address === "object" ? address?.port : undefined });
} catch (error) {
  telemetry.write("system", "api.listener_failed", processTrace, { code: errorCode(error) }, "error");
  await app.close();
  process.exitCode = 1;
}

import { buildApi } from "./api";
import { openStudio } from "./studio";

const studio = openStudio();
const app = buildApi(studio, { logger: true });
app.addHook("onClose", async () => studio.db.close());

function shutdown() {
  void app.close().catch((error: unknown) => {
    app.log.error(error);
    process.exitCode = 1;
  });
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

try {
  await app.listen({ host: "127.0.0.1", port: Number(process.env.PORT ?? 3000) });
} catch (error) {
  app.log.error(error);
  await app.close();
  process.exitCode = 1;
}

import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "./config";
import { migrate } from "./db/migrate";
import { JobRunner } from "./jobs/runner";
import { openStudio, type Studio } from "./studio";
import { ManualClock } from "./util";

export interface TestStudio extends Studio {
  clock: ManualClock;
  runner(): JobRunner;
  cleanup(): void;
}

export function makeTestStudio(): TestStudio {
  const dir = mkdtempSync(path.join(os.tmpdir(), "pixel-forge-test-"));
  const config = loadConfig({
    PIXELFORGE_DATA_DIR: dir, PIXELFORGE_LOG_DIR: path.join(dir, "logs"), PIXELFORGE_MIN_FREE_BYTES: "0", NODE_ENV: "test",
  });
  const clock = new ManualClock();
  const studio = openStudio({ config, clock, skipMigrationCheck: true, queue: { leaseMs: 30_000, backoffBaseMs: 1_000 } });
  migrate(studio.db);
  return {
    ...studio,
    clock,
    runner: () => new JobRunner(studio, { workerId: "worker-test", heartbeatMs: 3_600_000 }),
    cleanup() {
      studio.db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

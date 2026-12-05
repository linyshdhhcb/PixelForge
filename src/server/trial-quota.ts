import { resolvePaths, trialLimit } from "./config";
import { Db } from "./db/connection";
import { DomainFailure } from "./errors";

export function reservePlannerSession(dataDir: string) {
  const limit = trialLimit(process.env.PIXELFORGE_TRIAL_MAX_PLANNER_SESSIONS, "PIXELFORGE_TRIAL_MAX_PLANNER_SESSIONS");
  if (limit === undefined) return;
  const db = new Db(resolvePaths(dataDir).database);
  try {
    const { changes } = db.run(`
      INSERT INTO trial_counters(key, units) VALUES ('planner', 1)
      ON CONFLICT(key) DO UPDATE SET units = units + 1 WHERE units < :limit`, { limit });
    if (!changes) throw new DomainFailure("budget_exceeded", "The trial model session limit is exhausted", { limit });
  } finally { db.close(); }
}

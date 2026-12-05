import { mkdirSync } from "node:fs";
import path from "node:path";
import { loadConfig, type StudioConfig } from "./config";
import { Db } from "./db/connection";
import { assertMigrated } from "./db/migrate";
import { JobQueue, type QueueOptions } from "./jobs/queue";
import { Telemetry } from "./observability";
import { BlobStore } from "./storage/blob-store";
import { type Clock, systemClock } from "./util";

/**
 * Serviços compartilhados por web e worker. Ambos abrem o mesmo diretório de
 * dados; nenhum dos dois aplica migrações (isso é feito uma vez pelo comando
 * de desenvolvimento ou `bun run db:migrate`).
 */
export interface Studio {
  config: StudioConfig;
  db: Db;
  blobs: BlobStore;
  queue: JobQueue;
  clock: Clock;
  telemetry: Telemetry;
}

export function openStudio(opts: { config?: StudioConfig; clock?: Clock; queue?: Partial<QueueOptions>; skipMigrationCheck?: boolean } = {}): Studio {
  const config = opts.config ?? loadConfig();
  const clock = opts.clock ?? systemClock;
  for (const dir of [config.paths.dataDir, config.paths.blobs, config.paths.staging, config.paths.exports, config.paths.backups]) {
    mkdirSync(dir, { recursive: true });
  }
  const db = new Db(config.paths.database);
  if (!opts.skipMigrationCheck) {
    try {
      assertMigrated(db);
    } catch (err) {
      db.close();
      throw err;
    }
  }
  const telemetry = new Telemetry(db, clock, config.logRetention);
  return {
    config,
    db,
    clock,
    telemetry,
    blobs: new BlobStore(config.paths.blobs, path.join(config.paths.staging, "tmp"), config.minFreeBytes),
    queue: new JobQueue(db, clock, { leaseMs: config.leaseMs, maxActiveJobs: config.maxActiveJobs, ...opts.queue }, telemetry),
  };
}


import path from "node:path";

/**
 * Configuração local (02 §persistência). O catálogo fica fora do build em
 * `PIXELFORGE_DATA_DIR`; API e worker compartilham o mesmo diretório.
 */

export interface StudioPaths {
  dataDir: string;
  database: string;
  blobs: string;
  staging: string;
  exports: string;
  backups: string;
  dev: string;
}

export interface StudioConfig {
  paths: StudioPaths;
  logDirectory: string;
  /** Reserva mínima de disco antes de gravar staging/blobs. */
  minFreeBytes: number;
  /** Prazo da reserva de um job; o worker renova a cada terço. */
  leaseMs: number;
  generationConcurrency: number;
  maxActiveJobs?: number;
  logRetention?: { days: number; maxEvents: number };
}

/** Os comandos do Bun são executados na raiz do repositório. */
export const REPO_ROOT = path.resolve(process.env.PIXELFORGE_ROOT ?? process.cwd());

export function resolvePaths(dataDir: string): StudioPaths {
  const root = path.resolve(dataDir);
  return {
    dataDir: root,
    database: path.join(root, "studio.sqlite"),
    blobs: path.join(root, "blobs"),
    staging: path.join(root, "staging"),
    exports: path.join(root, "exports"),
    backups: path.join(root, "backups"),
    dev: path.join(root, "dev"),
  };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): StudioConfig {
  const dataDir = env.PIXELFORGE_DATA_DIR ?? path.join(REPO_ROOT, "data");
  const generationConcurrency = trialLimit(env.PIXELFORGE_GENERATION_CONCURRENCY, "PIXELFORGE_GENERATION_CONCURRENCY") ?? 2;
  if (generationConcurrency > 16) throw new RangeError("PIXELFORGE_GENERATION_CONCURRENCY must be between 1 and 16");
  return {
    generationConcurrency,
    paths: resolvePaths(dataDir),
    logDirectory: path.resolve(REPO_ROOT, env.PIXELFORGE_LOG_DIR?.trim() || "./logs"),
    minFreeBytes: Number(env.PIXELFORGE_MIN_FREE_BYTES ?? 256 * 1024 * 1024),
    leaseMs: Number(env.PIXELFORGE_LEASE_MS ?? 30_000),
    maxActiveJobs: trialLimit(env.PIXELFORGE_TRIAL_MAX_ACTIVE_JOBS, "PIXELFORGE_TRIAL_MAX_ACTIVE_JOBS"),
    logRetention: {
      days: Math.min(365, trialLimit(env.PIXELFORGE_LOG_RETENTION_DAYS, "PIXELFORGE_LOG_RETENTION_DAYS") ?? 14),
      maxEvents: Math.min(1_000_000, trialLimit(env.PIXELFORGE_LOG_MAX_EVENTS, "PIXELFORGE_LOG_MAX_EVENTS") ?? 50_000),
    },
  };
}

export function trialLimit(value: string | undefined, name: string) {
  if (value === undefined) return undefined;
  const count = Number(value);
  if (!/^[1-9][0-9]*$/.test(value) || !Number.isSafeInteger(count)) throw new Error(`Invalid ${name}`);
  return count;
}


export function acpTimeouts(env: NodeJS.ProcessEnv = process.env) {
  const timeout = (key: string, fallback: number) => {
    const ms = trialLimit(env[key], key) ?? fallback;
    if (ms > 2_147_483_647) throw new RangeError(`${key} exceeds the maximum timer duration`);
    return ms;
  };
  return { idleMs: timeout("PIXELFORGE_ACP_IDLE_TIMEOUT_MS", 180_000),
    maxMs: timeout("PIXELFORGE_ACP_MAX_DURATION_MS", 900_000) };
}

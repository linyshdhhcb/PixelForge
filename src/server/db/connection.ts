import { Database } from "bun:sqlite";

/**
 * Conexão SQLite (02 §persistência, item 4): `foreign_keys`, espera por escrita
 * ocupada e WAL em toda conexão. Transações são síncronas e curtas — rede e
 * processamento ficam fora delas por construção (a API não aceita `await`).
 */

/** Primeira versão com a correção do WAL-reset documentada pelo SQLite. */
export const MIN_SQLITE_VERSION = "3.51.3";

export type Params = Record<string, string | number | bigint | Uint8Array | null>;

export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  return 0;
}

export class Db {
  private readonly raw: Database;
  private closed = false;

  constructor(file: string, opts: { busyTimeoutMs?: number } = {}) {
    const timeout = opts.busyTimeoutMs ?? 5000;
    if (!Number.isInteger(timeout) || timeout < 0 || timeout > 0x7fffffff) {
      throw new RangeError("busyTimeoutMs must be a nonnegative 32-bit integer");
    }
    this.raw = new Database(file, { strict: true });
    try {
      const version = this.sqliteVersion();
      if (compareVersions(version, MIN_SQLITE_VERSION) < 0) {
        throw new Error(`SQLite ${version} não tem a correção de WAL; é preciso ≥ ${MIN_SQLITE_VERSION}`);
      }
      this.raw.exec(`PRAGMA busy_timeout = ${timeout}`);
      this.raw.exec("PRAGMA journal_mode = WAL");
      this.raw.exec("PRAGMA synchronous = NORMAL");
      this.raw.exec("PRAGMA foreign_keys = ON");
    } catch (error) {
      this.raw.close();
      throw error;
    }
  }

  sqliteVersion(): string {
    return this.get<{ v: string }>("SELECT sqlite_version() AS v")!.v;
  }

  // data_version changes on commits by other connections, total_changes counts this connection's writes.
  // A transaction may see an older snapshot or uncommitted data. Never share either with another request.
  readVersion() {
    if (this.raw.inTransaction) return undefined;
    return this.get<{ external: number; local: number }>(
      "SELECT data_version AS external, total_changes() AS local FROM pragma_data_version",
    );
  }

  get<T>(sql: string, params: Params = {}): T | undefined {
    return this.raw.query<T, [Params]>(sql).get(params) ?? undefined;
  }

  all<T>(sql: string, params: Params = {}): T[] {
    return this.raw.query<T, [Params]>(sql).all(params);
  }

  run(sql: string, params: Params = {}): { changes: number } {
    const { changes } = this.raw.query<unknown, [Params]>(sql).run(params);
    return { changes };
  }

  exec(sql: string): void {
    this.raw.exec(sql);
  }

  /**
   * Executa `fn` numa transação. `immediate` reserva a escrita logo no início
   * (reserva de jobs, publicação). Transações aninhadas reutilizam a externa.
   */
  transaction<T>(fn: () => T, mode: "deferred" | "immediate" = "immediate"): T {
    if (this.raw.inTransaction) return fn();
    this.raw.exec(mode === "immediate" ? "BEGIN IMMEDIATE" : "BEGIN");
    try {
      const result = fn();
      if (result instanceof Promise) throw new Error("Transação não pode ser assíncrona");
      this.raw.exec("COMMIT");
      return result;
    } catch (err) {
      if (this.raw.inTransaction) this.raw.exec("ROLLBACK");
      throw err;
    }
  }

  close(): void {
    if (this.closed) return;
    this.raw.close();
    this.closed = true;
  }
}

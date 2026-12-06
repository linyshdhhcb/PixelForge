import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import path from "node:path";
import type { AgentCommand } from "@/contracts/runtime-settings";
import { resolvePaths } from "@/server/config";
import { Db } from "@/server/db/connection";
import { sleep } from "@/server/util";

const ownership = new AsyncLocalStorage<string>();
const leaseMs = 30_000;
function identity(command: AgentCommand) {
  return path.basename(command.command).toLowerCase().replace(/\.exe$/, "");
}

export function tryAcpLease(db: Db, command: AgentCommand) {
  const id = identity(command);
  const token = randomUUID();
  const acquired = db.run(`INSERT INTO acp_session_leases VALUES (:id,:token,:expires) ON CONFLICT(identity)
    DO UPDATE SET token=excluded.token, expires_at=excluded.expires_at WHERE expires_at<=:now`,
    { id, token, expires: Date.now() + leaseMs, now: Date.now() });
  if (!acquired.changes) return null;
  const abort = new AbortController();
  const timer = setInterval(() => {
    try {
      if (db.run("UPDATE acp_session_leases SET expires_at=:expires WHERE identity=:id AND token=:token AND expires_at>:now",
        { id, token, expires: Date.now() + leaseMs, now: Date.now() }).changes) return;
    } catch { /* Stop the local session if its ownership cannot be proved. */ }
    abort.abort(new Error("Lost local Agent session ownership"));
  }, leaseMs / 3);
  return {
    signal: abort.signal, run: <T>(work: () => T) => ownership.run(id, work), release() {
      clearInterval(timer);
      db.transaction(() => {
        db.run("DELETE FROM acp_session_leases WHERE identity=:id AND token=:token", { id, token });
        db.run(`UPDATE jobs SET next_run_at=updated_at WHERE production_wait=1 AND state='queued'
        AND EXISTS(SELECT 1 FROM job_parts p WHERE p.job_id=jobs.id AND p.execution_state='ready')`);
      });
    }
  };
}

export async function withAcpSession<T>(dataDir: string, command: AgentCommand, signal: AbortSignal | undefined,
  run: (signal: AbortSignal | undefined) => Promise<T>) {
  if (ownership.getStore() === identity(command)) return run(signal);
  const db = new Db(resolvePaths(dataDir).database);
  try {
    for (; ;) {
      signal?.throwIfAborted();
      const lease = tryAcpLease(db, command);
      if (lease) {
        try { return await lease.run(() => run(signal ? AbortSignal.any([signal, lease.signal]) : lease.signal)); }
        finally { lease.release(); }
      }
      await sleep(250, signal);
    }
  } finally { db.close(); }
}

import { test, expect } from "bun:test";
import { createHash } from "node:crypto";
import { Db } from "./connection";
import { migrate, migrationStatus, loadMigrations } from "./migrate";

test("historical Windows checksums allow only exact line-ending differences", () => {
  const db = new Db(":memory:");
  try {
    const first = loadMigrations().slice(0, 16);
    migrate(db, first);
    const set = (version: number, sql: string) => db.run(
      "UPDATE schema_migrations SET checksum=:sha WHERE version=:version",
      { version, sha: createHash("sha256").update(sql).digest("hex") },
    );
    for (const m of first) set(m.version, m.sql.replace(/\n/g, "\r\n"));
    expect(migrationStatus(db, first).current).toBe(16);
    migrate(db);
    expect(migrationStatus(db).pending).toHaveLength(0);
    set(1, first[0]!.sql + "\nSELECT 1;");
    expect(() => migrationStatus(db)).toThrow("Migração 1");
  } finally {
    db.close();
  }
});

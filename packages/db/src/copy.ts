import { sql } from "kysely";
import type { Db } from "./connect.ts";

/**
 * Writes a complete, consistent copy of a SQLite database to `path` while the
 * app keeps running (`VACUUM INTO`). Copying the live file by hand can catch it
 * half-written: the newest changes sit in the -wal file beside it.
 * `path` must not exist yet. False on PostgreSQL, where `pg_dump` does this.
 */
export async function copyDatabaseTo(db: Db, path: string): Promise<boolean> {
  if (db.kind !== "sqlite") return false;
  await sql`vacuum into ${path}`.execute(db.kysely);
  return true;
}

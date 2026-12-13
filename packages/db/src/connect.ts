import { Kysely, PostgresDialect, SqliteDialect, sql } from "kysely";
import pg from "pg";
import { openSqlite } from "./sqlite.ts";
import type { Database } from "./schema.ts";

export type DbKind = "sqlite" | "postgres";
export type DbConfig = { kind: "sqlite"; path: string } | { kind: "postgres"; url: string; maxConnections?: number };

export interface Db {
  kind: DbKind;
  kysely: Kysely<Database>;
  close(): Promise<void>;
}

const INT8 = 20;
const NUMERIC = 1700;

/** Reads DATABASE_URL (PostgreSQL) or SQLITE_PATH; SQLite is the default. */
export function configFromEnv(env: Record<string, string | undefined>): DbConfig {
  const url = env.DATABASE_URL?.trim();
  if (url) {
    if (!/^postgres(ql)?:\/\//.test(url)) throw new Error("DATABASE_URL must start with postgres:// or postgresql://");
    const max = Number(env.DATABASE_POOL_MAX ?? 10);
    return { kind: "postgres", url, maxConnections: Number.isInteger(max) && max > 0 ? max : 10 };
  }
  return { kind: "sqlite", path: env.SQLITE_PATH?.trim() || "data/foodcost.db" };
}

export function connect(config: DbConfig): Db {
  if (config.kind === "sqlite") {
    const kysely = new Kysely<Database>({ dialect: new SqliteDialect({ database: openSqlite(config.path) }) });
    return { kind: "sqlite", kysely, close: () => kysely.destroy() };
  }
  // Timestamps are bigint epoch milliseconds: safe as JS numbers, so read them as numbers.
  const types = {
    getTypeParser: ((oid: number, format?: "text" | "binary") =>
      oid === INT8 || oid === NUMERIC ? (v: string) => Number(v) : pg.types.getTypeParser(oid, format)) as typeof pg.types.getTypeParser,
  };
  const pool = new pg.Pool({ connectionString: config.url, max: config.maxConnections ?? 10, types });
  watchPool(pool);
  const kysely = new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
  return { kind: "postgres", kysely, close: () => kysely.destroy() };
}

/**
 * An idle connection that the database or the network drops makes the pool emit "error". With no listener Node
 * treats that as an uncaught exception and the server stops. The pool throws the dead connection away and opens a
 * new one when a query needs it, so all that is left to do is to say so in the log (the message only: it can name
 * the host, never the password).
 */
export function watchPool(
  pool: { on(event: "error", listener: (err: Error) => void): unknown },
  log: (line: string) => void = console.error,
): void {
  pool.on("error", (err) => log(`Database: an idle connection was lost (${err.message}). A new one is opened when needed.`));
}

/**
 * PostgreSQL superusers and BYPASSRLS roles skip row-level security, which
 * removes the second wall between companies. Returns a warning to show the
 * admin, or null when the connection is safe.
 */
export async function isolationWarning(db: Db): Promise<string | null> {
  if (db.kind !== "postgres") return null;
  const { rows } = await sql<{ rolsuper: boolean; rolbypassrls: boolean }>`
    select rolsuper, rolbypassrls from pg_roles where rolname = current_user`.execute(db.kysely);
  const role = rows[0];
  if (role?.rolsuper || role?.rolbypassrls) {
    return "The database user can bypass row-level security. Connect with a normal user (not a superuser) so each company's data stays separated in the database too.";
  }
  return null;
}

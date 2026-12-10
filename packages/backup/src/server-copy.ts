import { chmodSync, existsSync, mkdirSync, readdirSync, renameSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { copyDatabaseTo, type Db } from "@foodcost/db";
import { stamp } from "./files.ts";

/**
 * A copy of the whole database, accounts and every company included: what to
 * put back when the server itself is lost. Company backups (bundle.ts) leave
 * sign-in accounts out on purpose; this is the other half.
 *
 * SQLite only. `VACUUM INTO` writes a complete, consistent copy while the app
 * keeps running; copying the live file by hand can catch it half-written
 * (the newest changes sit in the -wal file beside it). On PostgreSQL the
 * database's own tool does this (`pg_dump`), from outside the app.
 *
 * The file holds every company's data and all accounts (passwords hashed,
 * sealed fields still sealed), so it is readable by the app's user only and
 * is never offered for download in the app.
 */
export const SERVER_COPY_RE = /^foodcost-server-\d{8}-\d{6}\.db$/;
export interface ServerCopy {
  name: string;
  path: string;
  size: number;
  at: number;
}

const folder = (root: string) => join(root, "server");

/** Newest first. */
export function listServerCopies(root: string): ServerCopy[] {
  const dir = folder(root);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => SERVER_COPY_RE.test(n))
    .map((name) => {
      const st = statSync(join(dir, name));
      return { name, path: join(dir, name), size: st.size, at: st.mtimeMs };
    })
    .sort((a, b) => b.name.localeCompare(a.name));
}

/**
 * Writes a copy and keeps the newest `keep`. Null on PostgreSQL. Throws when the copy
 * can't be written or doesn't pass SQLite's own check (the bad file is removed).
 */
export async function writeServerCopy(db: Db, root: string, keep: number, now = new Date()): Promise<ServerCopy | null> {
  if (db.kind !== "sqlite") return null;
  const dir = folder(root);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const name = `foodcost-server-${stamp(now)}.db`;
  const path = join(dir, name);
  const part = `${path}.part`;
  if (existsSync(part)) unlinkSync(part);
  await copyDatabaseTo(db, part);
  try {
    chmodSync(part, 0o600);
    const copy = new DatabaseSync(part, { readOnly: true });
    try {
      const rows = copy.prepare("pragma quick_check").all() as { quick_check: string }[];
      if (rows.length !== 1 || rows[0]!.quick_check !== "ok")
        throw new Error(`the copy failed SQLite's check: ${rows[0]?.quick_check ?? "no answer"}`);
    } finally {
      copy.close();
    }
    renameSync(part, path);
  } catch (e) {
    if (existsSync(part)) unlinkSync(part);
    throw e;
  }
  for (const old of listServerCopies(root).slice(Math.max(1, keep))) unlinkSync(old.path);
  const st = statSync(path);
  return { name, path, size: st.size, at: st.mtimeMs };
}

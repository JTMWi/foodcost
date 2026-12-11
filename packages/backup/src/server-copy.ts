import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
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

/** Upgrade copies have their own name and their own limit: the nightly pruning never counts or removes them. */
export const UPGRADE_COPY_RE = /^foodcost-before-upgrade-\d{8}-\d{6}\.db$/;
export const UPGRADE_COPIES_KEPT = 3;

function list(root: string, re: RegExp): ServerCopy[] {
  const dir = folder(root);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => re.test(n))
    .map((name) => {
      const st = statSync(join(dir, name));
      return { name, path: join(dir, name), size: st.size, at: st.mtimeMs };
    })
    .sort((a, b) => b.name.localeCompare(a.name));
}

/** Newest first. */
export const listServerCopies = (root: string): ServerCopy[] => list(root, SERVER_COPY_RE);
/** Newest first. */
export const listUpgradeCopies = (root: string): ServerCopy[] => list(root, UPGRADE_COPY_RE);

/**
 * The steps every whole-database copy takes: written under a ".part" name, readable by the app's user only,
 * checked by SQLite itself, and only then given its real name. A copy that fails the check is removed.
 */
async function writeCheckedCopy(db: Db, root: string, name: string): Promise<ServerCopy> {
  const dir = folder(root);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, name);
  const part = `${path}.part`;
  if (existsSync(part)) unlinkSync(part);
  try {
    await copyDatabaseTo(db, part);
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
  const st = statSync(path);
  return { name, path, size: st.size, at: st.mtimeMs };
}

/**
 * Writes a copy and keeps the newest `keep`. Null on PostgreSQL. Throws when the copy
 * can't be written or doesn't pass SQLite's own check (the bad file is removed).
 */
export async function writeServerCopy(db: Db, root: string, keep: number, now = new Date()): Promise<ServerCopy | null> {
  if (db.kind !== "sqlite") return null;
  const copy = await writeCheckedCopy(db, root, `foodcost-server-${stamp(now)}.db`);
  for (const old of listServerCopies(root).slice(Math.max(1, keep))) unlinkSync(old.path);
  return copy;
}

/**
 * The copy kept before an update changes the database (see apps/server/src/upgrade.ts): the database as the
 * version before left it. Keeps the newest three. Null on PostgreSQL. Throws when it can't be written.
 */
export async function writeUpgradeCopy(db: Db, root: string, now = new Date()): Promise<ServerCopy | null> {
  if (db.kind !== "sqlite") return null;
  const copy = await writeCheckedCopy(db, root, `foodcost-before-upgrade-${stamp(now)}.db`);
  for (const old of listUpgradeCopies(root).slice(UPGRADE_COPIES_KEPT)) unlinkSync(old.path);
  return copy;
}

/** How the last nightly copy of the whole database went: BACKUP_DIR/server/status.json, for the app's user only. */
export interface ServerCopyStatus {
  at: number;
  ok: boolean;
}
const statusFile = (root: string) => join(folder(root), "status.json");

export function recordServerCopy(root: string, status: ServerCopyStatus): void {
  mkdirSync(folder(root), { recursive: true, mode: 0o700 });
  const tmp = `${statusFile(root)}.tmp`;
  writeFileSync(tmp, JSON.stringify({ at: status.at, ok: status.ok }), { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, statusFile(root));
}

/** Null when no copy was tried yet (or on PostgreSQL, where the app makes none). */
export function readServerCopyStatus(root: string): ServerCopyStatus | null {
  try {
    const s = JSON.parse(readFileSync(statusFile(root), "utf8")) as ServerCopyStatus;
    return typeof s.at === "number" && typeof s.ok === "boolean" ? { at: s.at, ok: s.ok } : null;
  } catch {
    return null;
  }
}

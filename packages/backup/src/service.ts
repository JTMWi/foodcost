import { withCompany, type ChangeContext, type Db, type Sealer } from "@foodcost/db";
import { countRows, decodeBackup, encodeBackup, gatherBackup, type BackupMeta, type Bundle } from "./bundle.ts";
import { listBackupFiles, NAME_RE, pruneBackupFiles, writeBackupFile, type BackupFile, type BackupKind } from "./files.ts";
import { applyBackup, type RestoreOptions, type RestoreResult } from "./restore.ts";
import { listServerCopies, writeServerCopy } from "./server-copy.ts";
import { getBackupKeep, getPassphrase, providerFor, readLocations, recordCopies, type LastCopy } from "./settings.ts";

/**
 * Making, copying and restoring backups. These run between company
 * transactions, never inside one: other hosts and the disk are slow, and
 * SQLite has a single connection.
 */
export interface BackupEnv {
  db: Db;
  /** BACKUP_DIR: one folder per company below it. */
  dir: string;
  sealer: Sealer | null;
  /** Nightly backups kept on the server when a business has not chosen its own number (BACKUP_KEEP); also for the whole-server copy. */
  keep: number;
}
export interface CopyResult {
  id: string;
  name: string;
  ok: boolean;
  error: string;
}
export interface MadeBackup extends BackupFile {
  counts: ReturnType<typeof countRows>;
  copies: CopyResult[];
}

async function companyOf(db: Db, companyId: string): Promise<BackupMeta["company"]> {
  const c = await db.kysely
    .selectFrom("companies")
    .select(["id", "name", "currency", "prices_include_tax"])
    .where("id", "=", companyId)
    .executeTakeFirstOrThrow();
  return { id: c.id, name: c.name, currency: c.currency, pricesIncludeTax: !!c.prices_include_tax };
}

export async function makeBackup(env: BackupEnv, companyId: string, kind: BackupKind, now = new Date()): Promise<MadeBackup> {
  const company = await companyOf(env.db, companyId);
  const { bundle, pass, keep } = await withCompany(env.db, companyId, async (s) => ({
    bundle: await gatherBackup(s, company, now.getTime()),
    pass: await getPassphrase(s, env.sealer),
    keep: await getBackupKeep(s, env.keep),
  }));
  const bytes = await encodeBackup(bundle, pass);
  const file = writeBackupFile(env.dir, companyId, kind, bytes, !!pass, now);
  pruneBackupFiles(env.dir, companyId, keep);
  const copies = kind === "pre-restore" ? [] : await copyToLocations(env, companyId, file.name, bytes, kind);
  return { ...file, counts: countRows(bundle), copies };
}

/** Copies a backup to every location that takes copies, and thins out old nightly files there. */
export async function copyToLocations(
  env: BackupEnv,
  companyId: string,
  name: string,
  bytes: Buffer,
  kind: BackupKind,
): Promise<CopyResult[]> {
  const locs = (await withCompany(env.db, companyId, readLocations)).filter((l) => l.auto);
  const out: CopyResult[] = [];
  const lasts: { id: string; last: LastCopy }[] = [];
  for (const l of locs) {
    const r: CopyResult = { id: l.id, name: l.name, ok: true, error: "" };
    try {
      const p = providerFor(env.sealer, companyId, l);
      await p.put(name, bytes);
      if (kind === "auto" && l.keep > 0) {
        const old = (await p.list())
          .filter((f) => f.name.startsWith("foodcost-auto-") && NAME_RE.test(f.name))
          .sort((a, b) => b.name.localeCompare(a.name))
          .slice(l.keep);
        for (const f of old) await p.del(f.name);
      }
    } catch (e) {
      r.ok = false;
      r.error = (e as Error).message;
    }
    out.push(r);
    lasts.push({ id: l.id, last: { at: Date.now(), ok: r.ok, error: r.error, file: name } });
  }
  await withCompany(env.db, companyId, (s) => recordCopies(s, lasts));
  return out;
}

/** Opens backup bytes with the typed passphrase, then the stored one. */
export async function openBackup(env: BackupEnv, companyId: string, bytes: Uint8Array, typed = ""): Promise<Bundle> {
  const stored = await withCompany(env.db, companyId, (s) => getPassphrase(s, env.sealer));
  return decodeBackup(bytes, [typed, stored]);
}

/** Makes a safety copy, then restores in one transaction. */
export async function restoreBackup(
  env: BackupEnv,
  companyId: string,
  bundle: Bundle,
  opts: RestoreOptions,
  ctx: ChangeContext,
): Promise<RestoreResult & { safetyCopy: string }> {
  const safety = await makeBackup(env, companyId, "pre-restore");
  const result = await withCompany(env.db, companyId, (s) => applyBackup(s, ctx, bundle, opts, env.sealer));
  return { ...result, safetyCopy: safety.name };
}

/** BACKUP_TIME "HH:MM" (server time) or "off". */
export function parseBackupTime(raw: string | undefined): { h: number; m: number } | null {
  const v = (raw ?? "02:30").trim().toLowerCase();
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(v);
  return m ? { h: Number(m[1]), m: Number(m[2]) } : null;
}

export function nextBackupRun(time: { h: number; m: number } | null, now = new Date()): number | null {
  if (!time) return null;
  const n = new Date(now);
  n.setHours(time.h, time.m, 0, 0);
  if (n.getTime() <= now.getTime()) n.setDate(n.getDate() + 1);
  return n.getTime();
}

/**
 * Once a day after `time`, a nightly backup for every company that has none
 * from today yet (so a restart doesn't make a second one). Returns a stop function.
 */
export function startNightlyBackups(
  env: BackupEnv,
  time: { h: number; m: number } | null,
  log: (message: string, detail?: unknown) => void,
  tickMs = 60_000,
): () => void {
  if (!time) return () => {};
  let lastDay = "";
  let running = false;
  const tick = async () => {
    const now = new Date();
    const day = now.toDateString();
    if (running || day === lastDay || now.getHours() * 60 + now.getMinutes() < time.h * 60 + time.m) return;
    running = true;
    lastDay = day;
    try {
      // First the whole database (accounts included), then each company's own backup.
      if (!listServerCopies(env.dir).some((f) => new Date(f.at).toDateString() === day)) {
        try {
          const copy = await writeServerCopy(env.db, env.dir, env.keep, now);
          if (copy) log("backup", { server: copy.name, bytes: copy.size });
        } catch (e) {
          log("warning", `The nightly copy of the whole database failed: ${(e as Error).message}`);
        }
      }
      for (const { id } of await env.db.kysely.selectFrom("companies").select("id").execute()) {
        if (listBackupFiles(env.dir, id).some((f) => f.kind === "auto" && new Date(f.at).toDateString() === day)) continue;
        try {
          const r = await makeBackup(env, id, "auto");
          log("backup", { company: id, file: r.name, copies: r.copies.map((c) => ({ name: c.name, ok: c.ok })) });
          for (const c of r.copies.filter((x) => !x.ok)) log("warning", `Backup copy to ${c.name} failed: ${c.error}`);
        } catch (e) {
          log("warning", `Nightly backup failed for company ${id}: ${(e as Error).message}`);
        }
      }
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), tickMs);
  timer.unref();
  const first = setTimeout(() => void tick(), Math.min(5000, tickMs));
  first.unref();
  return () => {
    clearInterval(timer);
    clearTimeout(first);
  };
}

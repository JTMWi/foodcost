import { withCompany, type ChangeContext, type Db, type Sealer } from "@foodcost/db";
import { countRows, decodeBackup, encodeBackup, gatherBackup, type BackupMeta, type Bundle } from "./bundle.ts";
import {
  discardBackupFile,
  listBackupFiles,
  NAME_RE,
  pruneBackupFiles,
  readBackupFile,
  writeBackupFile,
  type BackupFile,
  type BackupKind,
} from "./files.ts";
import type { Part } from "./parts.ts";
import { InputError } from "@foodcost/kitchen";
import { applyBackup, type RestoreOptions, type RestoreResult } from "./restore.ts";
import { listServerCopies, recordServerCopy, writeServerCopy } from "./server-copy.ts";
import {
  getBackupKeep,
  PassphraseBrokenError,
  PassphraseNeededError,
  providerFor,
  readLocations,
  readPassphrase,
  recordCopies,
  recordLastRun,
  safeError,
  type LastCopy,
} from "./settings.ts";
import { BACKUP_TABLES } from "./tables.ts";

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
  /** For tests: a disk that does not keep what it was given. The app always writes with `writeBackupFile`. */
  writeFile?: typeof writeBackupFile;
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

/**
 * Reads a backup file back from the disk, opens it with the passphrase and counts its rows per table and its
 * pictures against what was gathered. Throws when it is not the backup that was meant to be written.
 */
export async function checkBackupFile(env: BackupEnv, companyId: string, name: string, passphrase: string, bundle: Bundle): Promise<void> {
  const back = await decodeBackup(readBackupFile(env.dir, companyId, name), [passphrase]);
  for (const t of BACKUP_TABLES) {
    const wrote = bundle.tables[t].length;
    const read = back.tables[t]?.length ?? 0;
    if (read !== wrote) throw new Error(`${t} has ${read} rows in the file and ${wrote} in the database`);
  }
  if (back.pictures.size !== bundle.pictures.size)
    throw new Error(`the file has ${back.pictures.size} pictures and the database ${bundle.pictures.size}`);
  if (back.media.size !== bundle.media.size)
    throw new Error(`the file has ${back.media.size} pictures of tasks and the database ${bundle.media.size}`);
  if (back.papers.size !== bundle.papers.size)
    throw new Error(`the file has ${back.papers.size} papers of suppliers and the database ${bundle.papers.size}`);
  if (back.rentalFiles.size !== bundle.rentalFiles.size)
    throw new Error(`the file has ${back.rentalFiles.size} rental photos and the database ${bundle.rentalFiles.size}`);
}

/**
 * Makes a backup file, reads it back, and only then removes older ones and copies it elsewhere. A business that
 * chose encryption whose passphrase can't be opened gets no backup at all (PassphraseBrokenError), never a plain one.
 * With `parts` (only for a backup someone asks for by hand) the file holds those parts and is named for them; the
 * nightly backup and the safety copy before a restore are always of everything. `typed` counts only for that safety
 * copy, and only while the saved passphrase can't be opened.
 */
export async function makeBackup(
  env: BackupEnv,
  companyId: string,
  kind: BackupKind,
  now = new Date(),
  parts: Part[] | null = null,
  typed = "",
): Promise<MadeBackup> {
  if (parts && kind !== "manual") throw new Error("Only a backup made by hand can be of parts.");
  const company = await companyOf(env.db, companyId);
  const { bundle, pass, keep } = await withCompany(env.db, companyId, async (s) => ({
    // First, so nothing is gathered for a backup that won't be made.
    pass: await readPassphrase(s, env.sealer),
    bundle: await gatherBackup(s, company, now.getTime(), parts),
    keep: await getBackupKeep(s, env.keep),
  }));
  // The one way past a passphrase that can't be opened: the safety copy before a restore, under a passphrase typed
  // for it. Nothing is saved, so the nightly backups stay stopped until the passphrase is set again.
  const forRestore = pass.state === "broken" && kind === "pre-restore" ? typed : "";
  if (pass.state === "broken" && !forRestore) throw kind === "pre-restore" ? new PassphraseNeededError() : new PassphraseBrokenError();
  if (forRestore && forRestore.length < 8) throw new InputError("Use a passphrase of at least 8 characters.", "passphrase");
  const passphrase = pass.state === "open" ? pass.passphrase : forRestore;
  const bytes = await encodeBackup(bundle, passphrase);
  const file = (env.writeFile ?? writeBackupFile)(env.dir, companyId, kind, bytes, !!passphrase, now, bundle.meta.parts ?? null);
  try {
    await checkBackupFile(env, companyId, file.name, passphrase, bundle);
  } catch (e) {
    discardBackupFile(env.dir, companyId, file.name);
    throw new Error(
      `The backup file did not read back as it was written (${(e as Error).message}), so it was removed. Older backups were left as they are.`,
      { cause: e },
    );
  }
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
      // Kept in settings and shown: never with a password or a signed address in it.
      r.error = safeError(e);
    }
    out.push(r);
    lasts.push({ id: l.id, last: { at: Date.now(), ok: r.ok, error: r.error, file: name } });
  }
  await withCompany(env.db, companyId, (s) => recordCopies(s, lasts));
  return out;
}

/** Opens backup bytes with the typed passphrase, then the stored one. */
export async function openBackup(env: BackupEnv, companyId: string, bytes: Uint8Array, typed = ""): Promise<Bundle> {
  // A stored passphrase that can't be opened here is no help: the typed one is what there is.
  const stored = await withCompany(env.db, companyId, (s) => readPassphrase(s, env.sealer));
  return decodeBackup(bytes, [typed, stored.state === "open" ? stored.passphrase : ""]);
}

/**
 * Makes a safety copy, then restores in one transaction. `typedPassphrase` encrypts the safety copy of a business
 * whose saved passphrase can't be opened (`PassphraseNeededError` without one); otherwise it is not used.
 */
export async function restoreBackup(
  env: BackupEnv,
  companyId: string,
  bundle: Bundle,
  opts: RestoreOptions,
  ctx: ChangeContext,
  typedPassphrase = "",
): Promise<RestoreResult & { safetyCopy: string }> {
  const safety = await makeBackup(env, companyId, "pre-restore", new Date(), null, typedPassphrase);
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

/** A failed nightly backup is tried again after this long, at most `RETRIES` times that night. */
export const RETRY_MS = 15 * 60_000;
export const RETRIES = 3;

/** Businesses that chose encryption whose passphrase this server can't open: they get no backups until someone acts. */
export async function brokenPassphrases(env: BackupEnv): Promise<string[]> {
  const out: string[] = [];
  for (const { id } of await env.db.kysely.selectFrom("companies").select("id").execute())
    if ((await withCompany(env.db, id, (s) => readPassphrase(s, env.sealer))).state === "broken") out.push(id);
  return out;
}

/**
 * The nightly job, one step at a time (`tick`), so tests can drive it with their own clock.
 *
 * Once a day after `time`: the whole database first, then a backup for every business that has none from today
 * yet (so a restart doesn't make a second one). How it went is written down for each business (`backup.lastRun`)
 * and for the whole-database copy (status.json). A business whose backup failed is tried again 15 minutes
 * later, three times at most; then it waits for the next night, and the Backups screen says it failed.
 */
export function nightlyBackups(
  env: BackupEnv,
  time: { h: number; m: number },
  log: (message: string, detail?: unknown) => void,
  clock: () => Date = () => new Date(),
): { tick(): Promise<void> } {
  let lastDay = "";
  let running = false;
  /** Businesses to try again: how many tries they had, and when the next one is due. */
  const again = new Map<string, { tries: number; at: number }>();

  const madeToday = (id: string, day: string) =>
    listBackupFiles(env.dir, id).some((f) => f.kind === "auto" && new Date(f.at).toDateString() === day);

  /** One attempt for one business; true when it need not be tried again. */
  async function attempt(id: string, now: Date): Promise<boolean> {
    if (madeToday(id, now.toDateString())) return true;
    try {
      const r = await makeBackup(env, id, "auto", now);
      log("backup", { company: id, file: r.name, copies: r.copies.map((c) => ({ name: c.name, ok: c.ok })) });
      for (const c of r.copies.filter((x) => !x.ok)) log("warning", `Backup copy to ${c.name} failed: ${c.error}`);
      await withCompany(env.db, id, (s) =>
        recordLastRun(s, {
          at: now.getTime(),
          ok: true,
          file: r.name,
          error: "",
          copies: r.copies.map((c) => ({ id: c.id, name: c.name, ok: c.ok })),
        }),
      );
      return true;
    } catch (e) {
      log("warning", `Nightly backup failed for company ${id}: ${safeError(e)}`);
      await withCompany(env.db, id, (s) =>
        recordLastRun(s, { at: now.getTime(), ok: false, file: "", error: safeError(e), copies: [] }),
      ).catch((x: Error) => log("warning", `The failed backup of company ${id} could not be written down: ${safeError(x)}`));
      return false;
    }
  }

  async function tick() {
    if (running) return;
    const now = clock();
    const day = now.toDateString();
    const due = day !== lastDay && now.getHours() * 60 + now.getMinutes() >= time.h * 60 + time.m;
    const retry = [...again].filter(([, r]) => r.at <= now.getTime()).map(([id]) => id);
    if (!due && !retry.length) return;
    running = true;
    try {
      if (due) {
        lastDay = day;
        again.clear();
        // First the whole database (accounts included), then each company's own backup.
        if (!listServerCopies(env.dir).some((f) => new Date(f.at).toDateString() === day)) {
          try {
            const copy = await writeServerCopy(env.db, env.dir, env.keep, now);
            if (copy) {
              log("backup", { server: copy.name, bytes: copy.size });
              recordServerCopy(env.dir, { at: now.getTime(), ok: true });
            }
          } catch (e) {
            log("warning", `The nightly copy of the whole database failed: ${safeError(e)}`);
            try {
              recordServerCopy(env.dir, { at: now.getTime(), ok: false });
            } catch {
              /* the folder itself can't be written; the log has it */
            }
          }
        }
        for (const { id } of await env.db.kysely.selectFrom("companies").select("id").execute())
          if (!(await attempt(id, now))) again.set(id, { tries: 0, at: now.getTime() + RETRY_MS });
      } else {
        for (const id of retry) {
          const r = again.get(id)!;
          if (await attempt(id, now)) again.delete(id);
          else if (r.tries + 1 >= RETRIES) again.delete(id);
          else again.set(id, { tries: r.tries + 1, at: now.getTime() + RETRY_MS });
        }
      }
    } finally {
      running = false;
    }
  }
  return { tick };
}

/** Starts the nightly job on a timer. Returns a stop function. BACKUP_TIME "off" (null) starts nothing. */
export function startNightlyBackups(
  env: BackupEnv,
  time: { h: number; m: number } | null,
  log: (message: string, detail?: unknown) => void,
  tickMs = 60_000,
): () => void {
  // Said once at every start, nightly backups or not: these businesses get no backup until someone acts.
  void brokenPassphrases(env).then(
    (ids) => {
      for (const id of ids)
        log(
          "warning",
          `Company ${id} chose encrypted backups, but its passphrase can't be opened with this server's key (FOODCOST_SEAL_KEY). ` +
            "No backups are made for it until the earlier key is put back or the passphrase is set again under Backups.",
        );
    },
    () => {},
  );
  if (!time) return () => {};
  const job = nightlyBackups(env, time, log);
  const tick = () => job.tick().catch((e: Error) => log("warning", `The nightly backups stopped early: ${safeError(e)}`));
  const timer = setInterval(() => void tick(), tickMs);
  timer.unref();
  const first = setTimeout(() => void tick(), Math.min(5000, tickMs));
  first.unref();
  return () => {
    clearInterval(timer);
    clearTimeout(first);
  };
}

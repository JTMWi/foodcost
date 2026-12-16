import type { CompanyScope, Sealer } from "@foodcost/db";
import { InputError } from "@foodcost/kitchen";
import { LOCATION_TYPES, openProvider, RemoteError, type LocationConfig, type LocationType, type Provider } from "./remote.ts";

/**
 * Backup settings of one company, in company_settings: the encryption
 * passphrase and the other places backups are copied to. Passwords, keys and
 * the passphrase are sealed with this server's key and never leave it: they
 * are not part of a backup and a restore doesn't touch them.
 */
const PASS = "backup.passphrase";
const LOCS = "backup.locations";
const passContext = (companyId: string) => `company_settings.value:${companyId}:${PASS}`;
const secretContext = (companyId: string, id: string) => `company_settings.value:${companyId}:${LOCS}:${id}`;

export interface LastCopy {
  at: number;
  ok: boolean;
  error: string;
  file: string;
}
export interface StoredLocation {
  id: string;
  name: string;
  type: LocationType;
  cfg: LocationConfig;
  /** Sealed; "" when none. */
  secret: string;
  /** Copy every new backup here. */
  auto: boolean;
  /** Nightly backups to keep here; 0 keeps all. */
  keep: number;
  /** The address is on the restaurant's own network (a NAS). */
  allowPrivate: boolean;
  last: LastCopy | null;
}
export type PublicLocation = Omit<StoredLocation, "secret"> & { hasSecret: boolean };
export const publicLocation = ({ secret, ...l }: StoredLocation): PublicLocation => ({ ...l, hasSecret: !!secret });

async function read(scope: CompanyScope, key: string): Promise<string | null> {
  return (await scope.selectFrom("company_settings").select("value").where("key", "=", key).executeTakeFirst())?.value ?? null;
}
async function write(scope: CompanyScope, key: string, value: string) {
  const now = Date.now();
  await scope
    .insertInto("company_settings", { key, value, updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value, updated_at: now }))
    .execute();
}

const KEEP = "backup.keep";
export const BACKUP_KEEP_MAX = 365;
/** Nightly backups this business keeps on the server: its own choice, or `fallback` (BACKUP_KEEP) when it made none. */
export async function getBackupKeep(scope: CompanyScope, fallback: number): Promise<number> {
  const n = Number((await read(scope, KEEP)) ?? NaN);
  return Number.isInteger(n) && n >= 1 && n <= BACKUP_KEEP_MAX ? n : fallback;
}
export async function setBackupKeep(scope: CompanyScope, keep: unknown): Promise<number> {
  const n = Number(keep);
  if (keep == null || !Number.isInteger(n) || n < 1 || n > BACKUP_KEEP_MAX)
    throw new InputError(`Enter how many nightly backups to keep: a whole number from 1 to ${BACKUP_KEEP_MAX}.`, "keep", {
      key: "Enter how many nightly backups to keep: a whole number from 1 to {{BACKUP_KEEP_MAX}}.",
      values: { BACKUP_KEEP_MAX },
    });
  await write(scope, KEEP, String(n));
  return n;
}

/**
 * The passphrase a business set for its backups has three states, and the third must never be read as the first:
 * - none: no passphrase was set; backups are plain zips.
 * - open: set, and this server can open it.
 * - broken: set, but it can't be opened here (FOODCOST_SEAL_KEY is missing or is not the key it was sealed with).
 *   The business chose encryption, so no backup is made until someone puts the key back or sets the passphrase again.
 */
export type Passphrase = { state: "none" } | { state: "open"; passphrase: string } | { state: "broken" };
export type Encryption = "off" | "on" | "broken";

export async function readPassphrase(scope: CompanyScope, sealer: Sealer | null): Promise<Passphrase> {
  const v = await read(scope, PASS);
  if (!v) return { state: "none" };
  if (!sealer) return { state: "broken" };
  try {
    return { state: "open", passphrase: sealer.open(v, passContext(scope.companyId)) };
  } catch {
    return { state: "broken" };
  }
}

/** What the Backups screen says about encryption. */
export async function encryptionState(scope: CompanyScope, sealer: Sealer | null): Promise<Encryption> {
  const p = await readPassphrase(scope, sealer);
  return p.state === "none" ? "off" : p.state === "open" ? "on" : "broken";
}

/** Thrown instead of writing a plain backup for a business that chose encryption. */
export class PassphraseBrokenError extends InputError {
  constructor() {
    super(
      "This business chose encrypted backups, but the passphrase can't be opened with this server's key. No backup was made. " +
        "Put the earlier FOODCOST_SEAL_KEY back, or set the passphrase again.",
    );
    this.name = "PassphraseBrokenError";
  }
}

/** A restore of a business whose saved passphrase can't be opened: the safety copy needs one typed for it. */
export class PassphraseNeededError extends InputError {
  constructor() {
    super(
      "The saved backup passphrase can't be opened with this server's key. Type the passphrase to encrypt the safety copy with, then restore.",
      "passphrase",
    );
    this.name = "PassphraseNeededError";
  }
}

export async function setPassphrase(scope: CompanyScope, sealer: Sealer | null, input: { passphrase?: unknown; again?: unknown }) {
  if (!sealer)
    throw new InputError(
      "The server has no seal key (FOODCOST_SEAL_KEY), so it can't keep a passphrase. Ask whoever runs the server to set one.",
    );
  const pw = String(input.passphrase ?? "");
  if (pw.length < 8) throw new InputError("Use a passphrase of at least 8 characters.", "passphrase");
  if (pw !== String(input.again ?? "")) throw new InputError("The two passphrases are not the same.", "again");
  await write(scope, PASS, sealer.seal(pw, passContext(scope.companyId)));
}

export async function clearPassphrase(scope: CompanyScope) {
  await scope.deleteFrom("company_settings").where("key", "=", PASS).execute();
}

/**
 * How the last nightly backup of this business went. Kept in company_settings and never backed up
 * (it is about this server). The error is short and holds no password, key or signed address.
 */
const LAST_RUN = "backup.lastRun";
export interface LastRun {
  at: number;
  ok: boolean;
  /** The file that was made; "" when none was. */
  file: string;
  /** "" when it went well. */
  error: string;
  /** Each place the backup is copied to, and whether that copy arrived. */
  copies: { id: string; name: string; ok: boolean }[];
}

/**
 * An error as it may be kept and shown: no address keeps what follows "?" (a signed address carries its
 * key there) or a name and password before "@", and it is cut to 300 characters.
 */
export function safeError(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e);
  return text
    .replace(/(\w+:\/\/)[^\s/@]*@/g, "$1")
    .replace(/(\w+:\/\/[^\s?#]*)[?#]\S*/g, "$1")
    .replace(/\b(sig|signature|token|key|password|secret|X-Amz-[\w-]+)=[^\s&]+/gi, "$1=…")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

export async function recordLastRun(scope: CompanyScope, run: LastRun): Promise<void> {
  await write(scope, LAST_RUN, JSON.stringify({ ...run, error: safeError(run.error) }));
}
export async function readLastRun(scope: CompanyScope): Promise<LastRun | null> {
  try {
    const r = JSON.parse((await read(scope, LAST_RUN)) ?? "null") as LastRun | null;
    return r && typeof r.at === "number" ? r : null;
  } catch {
    return null;
  }
}

/** A nightly backup older than this, with nightly backups on, is overdue. */
export const OVERDUE_MS = 36 * 3600_000;
export type BackupNotice = "broken" | "failed" | "overdue" | "copyFailed" | null;

/**
 * What an owner must be told about backups, worst first: the passphrase can't be opened, the last nightly
 * backup failed, there has been none for 36 hours, or one did not reach another place. Null: nothing.
 * `newestNightly` is the time of the newest nightly file on the server (they are all read back when made).
 */
export function backupNotice(
  state: { encryption: Encryption; nightly: boolean; lastRun: LastRun | null; newestNightly: number | null },
  now = Date.now(),
): { notice: BackupNotice; overdue: boolean } {
  // Without a single nightly file, the last attempt is what there is to go by; a business that never had one is new.
  const last = state.newestNightly ?? state.lastRun?.at ?? null;
  const overdue = state.nightly && last !== null && now - last > OVERDUE_MS;
  const notice: BackupNotice =
    state.encryption === "broken"
      ? "broken"
      : state.lastRun && !state.lastRun.ok
        ? "failed"
        : overdue
          ? "overdue"
          : state.lastRun?.copies.some((c) => !c.ok)
            ? "copyFailed"
            : null;
  return { notice, overdue };
}

export async function readLocations(scope: CompanyScope): Promise<StoredLocation[]> {
  try {
    return (JSON.parse((await read(scope, LOCS)) ?? "[]") as StoredLocation[]).filter((l) => l && LOCATION_TYPES[l.type]);
  } catch {
    return [];
  }
}
const saveLocations = (scope: CompanyScope, l: StoredLocation[]) => write(scope, LOCS, JSON.stringify(l));

export function locationSecret(sealer: Sealer | null, companyId: string, l: StoredLocation): string {
  if (!l.secret) return "";
  if (!sealer) throw new RemoteError("The server has no seal key (FOODCOST_SEAL_KEY), so it can't open this location's password.");
  try {
    return sealer.open(l.secret, secretContext(companyId, l.id));
  } catch {
    throw new RemoteError("This location's password can't be opened on this server. Enter it again.");
  }
}

export function providerFor(sealer: Sealer | null, companyId: string, l: StoredLocation): Provider {
  return openProvider({ type: l.type, cfg: l.cfg, allowPrivate: l.allowPrivate }, locationSecret(sealer, companyId, l));
}

export interface LocationInput {
  id?: unknown;
  name?: unknown;
  type?: unknown;
  cfg?: Record<string, unknown>;
  secret?: unknown;
  auto?: unknown;
  keep?: unknown;
  allowPrivate?: unknown;
}

/** Turns the form into a location; a blank password keeps the stored one. An Azure address may carry its token after "?". */
export function locationFromInput(
  sealer: Sealer | null,
  companyId: string,
  input: LocationInput,
  old: StoredLocation | null,
): StoredLocation {
  const type = String(input.type ?? old?.type ?? "") as LocationType;
  if (!LOCATION_TYPES[type]) throw new InputError("Choose the kind of location.", "type");
  const src = input.cfg && typeof input.cfg === "object" ? input.cfg : ((old?.cfg ?? {}) as Record<string, unknown>);
  const cfg: LocationConfig = {};
  for (const k of ["endpoint", "region", "bucket", "prefix", "accessKey", "url", "username"] as const)
    if (src[k] !== undefined && src[k] !== null) cfg[k] = String(src[k]).trim().slice(0, 500);
  if (type === "s3" && src.pathStyle !== undefined) cfg.pathStyle = !!src.pathStyle;
  let secret = typeof input.secret === "string" && input.secret.trim() ? input.secret.trim() : null;
  if (type === "azure" && cfg.url?.includes("?")) {
    const q = cfg.url.slice(cfg.url.indexOf("?") + 1);
    cfg.url = cfg.url.split("?")[0]!;
    if (q) secret = q;
  }
  const id = old?.id ?? crypto.randomUUID().slice(0, 12);
  // A stored password or key must not follow a changed address, bucket or account: an admin could point it at their
  // own server. Changing where it goes means typing the secret for the new place.
  if (
    old &&
    !secret &&
    old.type === type &&
    old.secret &&
    (["endpoint", "url", "bucket", "accessKey", "username"] as const).some((k) => (cfg[k] ?? "") !== (old.cfg[k] ?? ""))
  )
    throw new InputError("Enter the password or key for the new address.", "secret");
  if (secret && !sealer)
    throw new InputError(
      "The server has no seal key (FOODCOST_SEAL_KEY), so it can't keep a password. Ask whoever runs the server to set one.",
    );
  const keepIn = input.keep === undefined ? (old?.keep ?? 0) : Number.parseInt(String(input.keep), 10) || 0;
  const l: StoredLocation = {
    id,
    type,
    cfg,
    name:
      String(input.name ?? old?.name ?? "")
        .trim()
        .slice(0, 60) || LOCATION_TYPES[type],
    secret: secret ? sealer!.seal(secret, secretContext(companyId, id)) : old?.type === type ? old.secret : "",
    auto: input.auto !== undefined ? !!input.auto : !!old?.auto,
    keep: Math.max(0, Math.min(3650, keepIn)),
    allowPrivate: input.allowPrivate !== undefined ? !!input.allowPrivate : !!old?.allowPrivate,
    last: old?.last ?? null,
  };
  try {
    providerFor(sealer, companyId, l);
  } catch (e) {
    throw new InputError((e as Error).message);
  }
  return l;
}

export async function saveLocation(scope: CompanyScope, sealer: Sealer | null, input: LocationInput): Promise<PublicLocation> {
  const all = await readLocations(scope);
  const old = input.id ? (all.find((l) => l.id === input.id) ?? null) : null;
  if (input.id && !old) throw new InputError("That location doesn't exist (any more).");
  const l = locationFromInput(sealer, scope.companyId, input, old);
  const i = all.findIndex((x) => x.id === l.id);
  if (i >= 0) all[i] = l;
  else all.push(l);
  if (all.length > 10) throw new InputError("Ten locations at most.");
  await saveLocations(scope, all);
  return publicLocation(l);
}

export async function removeLocation(scope: CompanyScope, id: string) {
  const all = await readLocations(scope);
  if (!all.some((l) => l.id === id)) throw new InputError("That location doesn't exist (any more).");
  await saveLocations(
    scope,
    all.filter((l) => l.id !== id),
  );
}

export async function locationById(scope: CompanyScope, id: string): Promise<StoredLocation> {
  const l = (await readLocations(scope)).find((x) => x.id === id);
  if (!l) throw new InputError("That location doesn't exist (any more).");
  return l;
}

/** Records how the last copy to each location went (read again first, so an edit made meanwhile survives). */
export async function recordCopies(scope: CompanyScope, copies: { id: string; last: LastCopy }[]) {
  if (!copies.length) return;
  const all = await readLocations(scope);
  for (const c of copies) {
    const l = all.find((x) => x.id === c.id);
    if (l) l.last = c.last;
  }
  await saveLocations(scope, all);
}

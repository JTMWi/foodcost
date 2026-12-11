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
    throw new InputError(`Enter how many nightly backups to keep: a whole number from 1 to ${BACKUP_KEEP_MAX}.`, "keep");
  await write(scope, KEEP, String(n));
  return n;
}

export const hasPassphrase = async (scope: CompanyScope) => !!(await read(scope, PASS));

/** "" when none is set or it can't be opened (another seal key). */
export async function getPassphrase(scope: CompanyScope, sealer: Sealer | null): Promise<string> {
  const v = await read(scope, PASS);
  if (!v || !sealer) return "";
  try {
    return sealer.open(v, passContext(scope.companyId));
  } catch {
    return "";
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

import { createHash, createHmac, pbkdf2, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { InputError, type CompanyScope } from "@foodcost/db";

/*
 * Clock-in PINs (ADR 0029, phase 3). A PIN is 4 to 6 digits, chosen by the person (or a one-time PIN from a manager) and kept only as a
 * salted PBKDF2-HMAC-SHA256 value, the "verifier". The same verifier serves the online check, the check value a kiosk keeps for offline use
 * (a hash of it, never the verifier) and the key that signs a punch the kiosk queued. Nobody can read a PIN back.
 */
const derive = promisify(pbkdf2);

/** At least 600,000 rounds. A test may lower `iterations` to stay fast; nothing else does. */
export const PIN_SETTINGS = { iterations: 600_000 };
export const PIN_TRIES = 5;
export const PIN_LOCK_MS = 10 * 60_000;
/** How long each lock in a row lasts: ten minutes, an hour, then a day every time, until a right PIN or a new PIN. */
export const PIN_LOCKS_MS = [PIN_LOCK_MS, 60 * 60_000, 24 * 60 * 60_000];
export const PIN_MIN = 4;
export const PIN_MAX = 6;
/**
 * Offline kiosks accept only PINs this long. A tablet that works offline holds a check value per person, and whoever copies it off the
 * tablet can try every PIN against it without the lock: six digits make that ten times the work of five, no more (ADR 0029, "what a
 * stolen tablet gives away"). Was 5 until the security audit of 14 December 2026.
 */
export const PIN_MIN_OFFLINE = 6;

const COMMON = new Set(["0000", "1212", "2000", "2580", "0852", "1004", "6969", "1122", "4200", "5683", "1313", "2001", "1999", "2468"]);

/** The reason a PIN is refused, or null. Plain words: the person reads this. */
export function weakPin(pin: string): string | null {
  if (!/^\d+$/.test(pin)) return "A PIN is digits only.";
  if (pin.length < PIN_MIN || pin.length > PIN_MAX) return `A PIN has ${PIN_MIN} to ${PIN_MAX} digits.`;
  const d = [...pin].map(Number);
  if (d.every((x) => x === d[0])) return "That PIN is too easy to guess: the same digit again and again. Choose another.";
  const steps = d.slice(1).map((x, i) => x - d[i]!);
  if (steps.every((x) => x === 1) || steps.every((x) => x === -1)) return "That PIN is too easy to guess: digits in a row. Choose another.";
  if (COMMON.has(pin) || COMMON.has(pin.slice(0, 4)) || pin === "123123") return "That PIN is one that many people choose. Choose another.";
  return null;
}

const derived = async (pin: string, salt: Buffer, iterations: number) => derive(pin, salt, iterations, 32, "sha256");
const b64 = (b: Buffer) => b.toString("base64");

export interface PinStatus {
  set: boolean;
  digits: number | null;
  mustChange: boolean;
  setAt: number | null;
  lockedUntil: number | null;
}

export async function pinStatus(scope: CompanyScope, staffId: string, now = Date.now()): Promise<PinStatus> {
  const r = await scope
    .selectFrom("staff_pins")
    .select(["digits", "must_change", "set_at", "locked_until"])
    .where("staff_id", "=", staffId)
    .executeTakeFirst();
  if (!r) return { set: false, digits: null, mustChange: false, setAt: null, lockedUntil: null };
  const lockedUntil = r.locked_until != null && Number(r.locked_until) > now ? Number(r.locked_until) : null;
  return { set: true, digits: r.digits, mustChange: r.must_change === 1, setAt: Number(r.set_at), lockedUntil };
}

/** Saves a PIN (a new one, or a person's own choice over an old one). A one-time PIN from a manager sets `mustChange`. */
export async function setPin(
  scope: CompanyScope,
  staffId: string,
  pin: unknown,
  opts: { mustChange?: boolean; now?: number } = {},
): Promise<void> {
  const text = typeof pin === "string" ? pin.trim() : "";
  const why = weakPin(text);
  if (why) throw new InputError(why, "pin");
  const person = await scope.selectFrom("staff").select("id").where("id", "=", staffId).where("archived_at", "is", null).executeTakeFirst();
  if (!person) throw new InputError("That person isn't in the staff list.", "staffId");
  const salt = randomBytes(16);
  const iterations = PIN_SETTINGS.iterations;
  const verifier = b64(await derived(text, salt, iterations));
  const row = {
    salt: b64(salt),
    verifier,
    iterations,
    digits: text.length,
    must_change: opts.mustChange ? 1 : 0,
    set_at: opts.now ?? Date.now(),
    failed_count: 0,
    locked_until: null,
    lock_count: 0,
  };
  const had = await scope.selectFrom("staff_pins").select("staff_id").where("staff_id", "=", staffId).executeTakeFirst();
  if (had) await scope.updateTable("staff_pins").set(row).where("staff_id", "=", staffId).execute();
  else await scope.insertInto("staff_pins", { staff_id: staffId, ...row }).execute();
}

/** A PIN a manager gives to someone with no login of their own: six random digits, not a weak one. Returned once; only its check is kept. */
export async function giveOneTimePin(scope: CompanyScope, staffId: string, now = Date.now()): Promise<string> {
  const owner = await scope
    .selectFrom("staff")
    .select("user_id")
    .where("id", "=", staffId)
    .where("archived_at", "is", null)
    .executeTakeFirst();
  if (!owner) throw new InputError("That person isn't in the staff list.", "staffId");
  if (owner.user_id)
    throw new InputError("This person has a login and chooses their own PIN. You can clear theirs, and they choose again.", "staffId");
  const draw = () => String(randomInt(0, 1_000_000)).padStart(6, "0");
  let pin = draw();
  while (weakPin(pin)) pin = draw();
  await setPin(scope, staffId, pin, { mustChange: true, now });
  return pin;
}

export async function clearPin(scope: CompanyScope, staffId: string): Promise<boolean> {
  const r = await scope.deleteFrom("staff_pins").where("staff_id", "=", staffId).executeTakeFirst();
  return Number(r.numDeletedRows) > 0;
}

export type PinCheck =
  | { ok: true; digits: number; mustChange: boolean }
  | { ok: false; reason: "none" }
  | { ok: false; reason: "locked"; lockedUntil: number }
  | { ok: false; reason: "wrong"; triesLeft: number; justLocked: boolean; lockedUntil: number | null };

/**
 * Checks a typed PIN. Five wrong tries lock the person at every kiosk for ten minutes, five more after that for an hour, and every five
 * after that for a day, so guessing a PIN at the kiosk takes months and not hours; a right PIN (or a new one) starts again from ten minutes.
 * The answer is returned, never thrown, so the count it wrote is kept when the caller's transaction ends.
 */
export async function checkPin(scope: CompanyScope, staffId: string, pin: unknown, now = Date.now()): Promise<PinCheck> {
  await scope.lock(`pin:${staffId}`);
  const r = await scope.selectFrom("staff_pins").selectAll().where("staff_id", "=", staffId).executeTakeFirst();
  if (!r) return { ok: false, reason: "none" };
  if (r.locked_until != null && Number(r.locked_until) > now) return { ok: false, reason: "locked", lockedUntil: Number(r.locked_until) };
  const typed = typeof pin === "string" && /^\d{1,12}$/.test(pin) ? pin : "";
  const mine = Buffer.from(r.verifier, "base64");
  const theirs = typed ? await derived(typed, Buffer.from(r.salt, "base64"), r.iterations) : Buffer.alloc(0);
  if (theirs.length === mine.length && timingSafeEqual(theirs, mine)) {
    if (r.failed_count !== 0 || r.locked_until != null || r.lock_count !== 0)
      await scope
        .updateTable("staff_pins")
        .set({ failed_count: 0, locked_until: null, lock_count: 0 })
        .where("staff_id", "=", staffId)
        .execute();
    return { ok: true, digits: r.digits, mustChange: r.must_change === 1 };
  }
  const failed = r.failed_count + 1;
  const lock = failed >= PIN_TRIES;
  const lockedUntil = lock ? now + PIN_LOCKS_MS[Math.min(r.lock_count, PIN_LOCKS_MS.length - 1)]! : null;
  await scope
    .updateTable("staff_pins")
    .set({ failed_count: lock ? 0 : failed, locked_until: lockedUntil, ...(lock ? { lock_count: r.lock_count + 1 } : {}) })
    .where("staff_id", "=", staffId)
    .execute();
  return { ok: false, reason: "wrong", triesLeft: Math.max(0, PIN_TRIES - failed), justLocked: lock, lockedUntil };
}

/* ---- offline use ---- */

export interface OfflineEntry {
  id: string;
  salt: string;
  /** base64 of SHA-256 of the verifier: lets a tablet tell a right PIN from a wrong one without being able to sign for anyone. */
  check: string;
  iterations: number;
}

/** What a tablet may keep for these people: only those whose PIN is long enough, and never the verifier. */
export async function offlineEntries(scope: CompanyScope, staffIds: string[]): Promise<OfflineEntry[]> {
  if (!staffIds.length) return [];
  const rows = await scope
    .selectFrom("staff_pins")
    .select(["staff_id", "salt", "verifier", "iterations", "digits"])
    .where("staff_id", "in", staffIds)
    .where("digits", ">=", PIN_MIN_OFFLINE)
    // A one-time PIN must be changed at a kiosk that is online first.
    .where("must_change", "=", 0)
    .execute();
  return rows.map((r) => ({
    id: r.staff_id,
    salt: r.salt,
    check: createHash("sha256").update(Buffer.from(r.verifier, "base64")).digest("base64"),
    iterations: r.iterations,
  }));
}

/** What a kiosk signs for one queued punch: the same text on the tablet and here. */
export const punchText = (p: { eventId: string; staffId: string; action: string; at: number }) =>
  `${p.eventId}|${p.staffId}|${p.action}|${p.at}`;

/** True when `sig` (base64) is the HMAC of the punch under this person's verifier: a right PIN was typed. False when the person has none. */
export async function punchSignatureOk(
  scope: CompanyScope,
  p: { eventId: string; staffId: string; action: string; at: number },
  sig: unknown,
): Promise<boolean> {
  if (typeof sig !== "string" || sig.length > 100) return false;
  const r = await scope.selectFrom("staff_pins").select("verifier").where("staff_id", "=", p.staffId).executeTakeFirst();
  if (!r) return false;
  const want = createHmac("sha256", Buffer.from(r.verifier, "base64")).update(punchText(p)).digest();
  const got = Buffer.from(sig, "base64");
  return got.length === want.length && timingSafeEqual(got, want);
}

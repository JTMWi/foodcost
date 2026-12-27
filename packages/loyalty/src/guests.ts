import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { InputError, type CompanyScope, type Sealer } from "@foodcost/db";
import { getProgram, type Mode } from "./program.ts";

/*
 * Guests and their cards (ADR 0040). A guest gives only what the program asks for (a first name, an email, a birth date: each off, optional
 * or required), all of it sealed. The card is a random code (no link, nothing about the guest in it) and the guest's own page is opened
 * with a key of which only a hash is kept. What a guest agreed to is a log that is only ever added to; withdrawing "points" closes the
 * card and blanks the details, and the ledger keeps only the guest's number.
 */
/** The version of the words the guest agreed to. A change of the words is a new number, so the log says which words were agreed. */
export const TEXT_VERSION = 1;
export const PURPOSES = ["points", "promotions"] as const;
export type Purpose = (typeof PURPOSES)[number];
/** The youngest age a guest may join at (John, L11, until a lawyer says otherwise). */
export const MIN_AGE = 16;

const hash = (secret: string) => createHash("sha256").update(secret).digest("hex");
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
/** A card code: `FC1-` and twelve random characters without look-alikes. It names no guest and is not an address. */
export function newCode(): string {
  const bytes = randomBytes(12);
  let out = "";
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
  return `FC1-${out.slice(0, 4)}-${out.slice(4, 8)}-${out.slice(8, 12)}`;
}
/** Upper case, no spaces; what a person typed or a scan read. */
export const cleanCode = (raw: string): string => raw.trim().toUpperCase().replace(/\s+/g, "");

function detail(raw: unknown, mode: Mode, field: string, what: string, max: number): string | null {
  const empty = raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "");
  if (mode === "off") {
    if (!empty) throw new InputError(`This business does not ask for the ${what}.`, field);
    return null;
  }
  if (empty) {
    if (mode === "required") throw new InputError(`Type your ${what}.`, field);
    return null;
  }
  if (typeof raw !== "string") throw new InputError(`Type your ${what} as text.`, field);
  const t = raw.trim().replace(/\s+/g, " ");
  if (t.length > max) throw new InputError(`Keep the ${what} under ${max} characters.`, field);
  return t;
}

function birthDate(raw: string | null, now: number): string | null {
  if (raw === null) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  const d = m ? new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!)) : null;
  if (!m || !d || d.getUTCMonth() !== +m[2]! - 1)
    throw new InputError("Type the birth date as year-month-day, for example 1990-04-23.", "birthDate");
  const today = new Date(now);
  let age = today.getUTCFullYear() - d.getUTCFullYear();
  if (today.getUTCMonth() < d.getUTCMonth() || (today.getUTCMonth() === d.getUTCMonth() && today.getUTCDate() < d.getUTCDate())) age--;
  if (age < 0 || age > 120) throw new InputError("Check the birth date.", "birthDate");
  if (age < MIN_AGE) throw new InputError(`The loyalty card is for guests aged ${MIN_AGE} or older.`, "birthDate");
  return raw;
}

/** Adds one line to the consent log. A guest's lines are kept in order, one millisecond apart at the least. */
export async function logConsent(
  scope: CompanyScope,
  guestId: string,
  purpose: Purpose,
  given: boolean,
  how: string,
  now: number,
): Promise<void> {
  const last = await scope
    .selectFrom("loyalty_consents")
    .select("at")
    .where("guest_id", "=", guestId)
    .orderBy("at", "desc")
    .limit(1)
    .executeTakeFirst();
  const at = Math.max(now, last ? Number(last.at) + 1 : 0);
  await scope
    .insertInto("loyalty_consents", {
      id: crypto.randomUUID(),
      guest_id: guestId,
      purpose,
      text_version: TEXT_VERSION,
      given: given ? 1 : 0,
      how,
      at,
    })
    .execute();
}

/** How a yes to special offers is written once the guest opened the link in the mail (the second step). A yes written any other way does not count. */
export const CONFIRMED_HOW = "email";
const agreedProperly = (purpose: Purpose, how: string) => purpose !== "promotions" || how === CONFIRMED_HOW;

/** What each purpose stands at now: the latest line of the log for it. */
export async function consentsOf(scope: CompanyScope, guestId: string): Promise<Record<Purpose, boolean>> {
  const rows = await scope
    .selectFrom("loyalty_consents")
    .select(["purpose", "given", "how"])
    .where("guest_id", "=", guestId)
    .orderBy("at")
    .execute();
  const now: Record<Purpose, boolean> = { points: false, promotions: false };
  for (const r of rows) now[r.purpose] = r.given === 1 && agreedProperly(r.purpose, r.how);
  return now;
}

export interface Join {
  firstName?: unknown;
  email?: unknown;
  birthDate?: unknown;
  /** The two boxes, neither ticked for the guest. Points is needed to have a card. */
  points?: unknown;
  promotions?: unknown;
  /** Where the guest agreed: `page` for the guest's own page, `staff` when someone typed it in with the guest. */
  how?: unknown;
}
export interface Joined {
  guestId: string;
  /** What the card carries, as a QR code. */
  code: string;
  /** The guest ticked the box for special offers: nothing is agreed yet, a mail with a link has to be answered first (`startOptIn`). */
  promotionsAsked: boolean;
  /** Opens the guest's own page. Shown once; only its hash is kept. */
  key: string;
}

/** A new guest and a first card. The guest agreed to points, or there is no card. */
export async function joinGuest(scope: CompanyScope, sealer: Sealer, input: Join, now = Date.now()): Promise<Joined> {
  if (input.points !== true) throw new InputError("To have a card you have to agree to collect points. Tick the box to go on.", "points");
  const program = await getProgram(scope);
  const firstName = detail(input.firstName, program.firstNameMode, "firstName", "first name", 60);
  const email = detail(input.email, program.emailMode, "email", "email address", 120);
  if (email !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new InputError("Check the email address.", "email");
  const born = birthDate(detail(input.birthDate, program.birthDateMode, "birthDate", "birth date", 10), now);
  const how = input.how === "staff" ? "staff" : "page";
  if (input.promotions === true && email === null)
    throw new InputError("To hear about special offers we need your email address. Fill it in, or untick the box.", "email");

  const id = crypto.randomUUID();
  const seal = (v: string | null, column: string) => (v === null ? null : sealer.seal(v, `loyalty_guests.${column}:${id}`));
  await scope
    .insertInto("loyalty_guests", {
      id,
      first_name: seal(firstName, "first_name"),
      email: seal(email, "email"),
      birth_date: seal(born, "birth_date"),
      joined_at: now,
      last_activity_at: now,
      closed_at: null,
      closed_why: null,
    })
    .execute();
  await logConsent(scope, id, "points", true, how, now);
  const card = await addCard(scope, id, now);
  return { guestId: id, ...card, promotionsAsked: input.promotions === true };
}

async function addCard(scope: CompanyScope, guestId: string, now: number): Promise<{ code: string; key: string }> {
  const code = newCode();
  const key = randomBytes(32).toString("base64url");
  await scope
    .insertInto("loyalty_cards", {
      id: crypto.randomUUID(),
      guest_id: guestId,
      code,
      key_hash: hash(key),
      state: "live",
      created_at: now,
      replaced_at: null,
    })
    .execute();
  return { code, key };
}

/** A lost phone: a new card, and the old code and key stop working. */
export async function replaceCard(scope: CompanyScope, guestId: string, now = Date.now()): Promise<{ code: string; key: string }> {
  const guest = await scope.selectFrom("loyalty_guests").select("closed_at").where("id", "=", guestId).executeTakeFirst();
  if (!guest) throw new InputError("That guest is gone.");
  if (guest.closed_at !== null) throw new InputError("This card is closed.");
  await scope
    .updateTable("loyalty_cards")
    .set({ state: "replaced", replaced_at: now })
    .where("guest_id", "=", guestId)
    .where("state", "=", "live")
    .execute();
  return addCard(scope, guestId, now);
}

/** The guest of a live card read from its code; null for anything else, the same for every reason. */
export async function guestOfCode(scope: CompanyScope, code: string): Promise<{ guestId: string; firstName: string | null } | null> {
  const row = await scope
    .selectFrom("loyalty_cards")
    .select(["guest_id", "key_hash"])
    .where("code", "=", cleanCode(code))
    .where("state", "=", "live")
    .executeTakeFirst();
  if (!row) return null;
  const guest = await scope
    .selectFrom("loyalty_guests")
    .select(["id", "first_name", "closed_at"])
    .where("id", "=", row.guest_id)
    .executeTakeFirst();
  if (!guest || guest.closed_at !== null) return null;
  return { guestId: guest.id, firstName: guest.first_name };
}

/** Whether the key opens the guest's page for this card; null for a wrong key, an old card or a closed guest. */
export async function guestOfKey(scope: CompanyScope, code: string, key: string): Promise<string | null> {
  const row = await scope
    .selectFrom("loyalty_cards")
    .select(["guest_id", "key_hash"])
    .where("code", "=", cleanCode(code))
    .where("state", "=", "live")
    .executeTakeFirst();
  const want = Buffer.from(row?.key_hash ?? hash("none"), "hex");
  const got = Buffer.from(hash(key), "hex");
  const same = want.length === got.length && timingSafeEqual(want, got);
  if (!row || !same) return null;
  const guest = await scope.selectFrom("loyalty_guests").select("closed_at").where("id", "=", row.guest_id).executeTakeFirst();
  return guest && guest.closed_at === null ? row.guest_id : null;
}

/** Closes the card and blanks what the guest gave. The guest's number stays, so the ledger still adds up and names no one. */
export async function closeGuest(
  scope: CompanyScope,
  guestId: string,
  why: "withdrawn" | "expired" | "erased",
  how: string,
  now = Date.now(),
): Promise<void> {
  const guest = await scope
    .selectFrom("loyalty_guests")
    .select(["id", "closed_at", "closed_why"])
    .where("id", "=", guestId)
    .executeTakeFirst();
  if (!guest) throw new InputError("That guest is gone.");
  const state = await consentsOf(scope, guestId);
  for (const purpose of PURPOSES) if (state[purpose]) await logConsent(scope, guestId, purpose, false, how, now);
  await scope.deleteFrom("loyalty_optins").where("guest_id", "=", guestId).execute();
  await scope.deleteFrom("loyalty_mail_sends").where("guest_id", "=", guestId).execute();
  await scope
    .updateTable("loyalty_guests")
    .set({
      first_name: null,
      email: null,
      birth_date: null,
      closed_at: guest.closed_at ?? now,
      // An erasure on request says so even for a card that had already closed.
      closed_why: why === "erased" ? "erased" : (guest.closed_why ?? why),
    })
    .where("id", "=", guestId)
    .execute();
  await scope
    .updateTable("loyalty_cards")
    .set({ state: "replaced", replaced_at: now })
    .where("guest_id", "=", guestId)
    .where("state", "=", "live")
    .execute();
}

/** The guest takes back an agreement. Withdrawing points closes the card; withdrawing promotions only stops them. */
export async function withdrawConsent(
  scope: CompanyScope,
  guestId: string,
  purpose: Purpose,
  how: string,
  now = Date.now(),
): Promise<void> {
  if (!PURPOSES.includes(purpose)) throw new InputError("Choose points or promotions.", "purpose");
  if (purpose === "points") return closeGuest(scope, guestId, "withdrawn", how, now);
  const state = await consentsOf(scope, guestId);
  if (state.promotions) await logConsent(scope, guestId, "promotions", false, how, now);
  await scope.deleteFrom("loyalty_optins").where("guest_id", "=", guestId).execute();
}

/** The guests who agreed to a purpose and have not taken it back, still holding an open card. Promotions go only to these. */
export async function guestsWhoAgreed(scope: CompanyScope, purpose: Purpose): Promise<string[]> {
  const rows = await scope
    .selectFrom("loyalty_consents")
    .select(["guest_id", "given", "how"])
    .where("purpose", "=", purpose)
    .orderBy("at")
    .execute();
  const now = new Map<string, boolean>();
  for (const r of rows) now.set(r.guest_id, r.given === 1 && agreedProperly(purpose, r.how));
  const open = new Set((await scope.selectFrom("loyalty_guests").select("id").where("closed_at", "is", null).execute()).map((g) => g.id));
  return [...now]
    .filter(([id, given]) => given && open.has(id))
    .map(([id]) => id)
    .sort();
}

export interface GuestExport {
  guest: {
    id: string;
    firstName: string | null;
    email: string | null;
    birthDate: string | null;
    joinedAt: number;
    closedAt: number | null;
  };
  consents: { purpose: Purpose; given: boolean; textVersion: number; how: string; at: number }[];
  ledger: { kind: string; points: number; stamps: number; saleId: string | null; at: number; note: string | null }[];
}

/** Everything held about one guest, for the guest who asks. The details are opened here and nowhere else. */
export async function exportGuest(scope: CompanyScope, sealer: Sealer, guestId: string): Promise<GuestExport> {
  const g = await scope.selectFrom("loyalty_guests").selectAll().where("id", "=", guestId).executeTakeFirst();
  if (!g) throw new InputError("That guest is gone.");
  const open = (v: string | null, column: string) => (v === null ? null : sealer.open(v, `loyalty_guests.${column}:${g.id}`));
  const consents = await scope.selectFrom("loyalty_consents").selectAll().where("guest_id", "=", guestId).orderBy("at").execute();
  const ledger = await scope.selectFrom("loyalty_ledger").selectAll().where("guest_id", "=", guestId).orderBy("at").orderBy("id").execute();
  return {
    guest: {
      id: g.id,
      firstName: open(g.first_name, "first_name"),
      email: open(g.email, "email"),
      birthDate: open(g.birth_date, "birth_date"),
      joinedAt: Number(g.joined_at),
      closedAt: g.closed_at === null ? null : Number(g.closed_at),
    },
    consents: consents.map((c) => ({
      purpose: c.purpose,
      given: c.given === 1,
      textVersion: c.text_version,
      how: c.how,
      at: Number(c.at),
    })),
    ledger: ledger.map((l) => ({ kind: l.kind, points: l.points, stamps: l.stamps, saleId: l.sale_id, at: Number(l.at), note: l.note })),
  };
}

/** Erases a guest on request: the card closes and the details are gone. */
export const eraseGuest = (scope: CompanyScope, guestId: string, how: string, now = Date.now()) =>
  closeGuest(scope, guestId, "erased", how, now);

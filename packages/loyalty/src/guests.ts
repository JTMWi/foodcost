import { InputError, type CompanyScope, type Sealer } from "@foodcost/db";
import { cleanCode, codeHash, keyHash, newCode, newKey } from "./codes.ts";

/*
 * Guests (ADR 0040). Nothing is required but the one thing a card needs: that the guest agrees to collect points. A first name and an
 * email are optional and sealed. A guest who takes the points consent back, or asks to be deleted, is erased: the card stops working and
 * what names them is gone; the row stays empty so the counts of the ledger stay and name nobody.
 */
export const PURPOSES = ["points", "promotions"] as const;
export type Purpose = (typeof PURPOSES)[number];
const ctx = (column: string, id: string) => `loyalty_guests.${column}:${id}`;

export interface JoinInput {
  firstName?: unknown;
  email?: unknown;
  /** Must be true: a card with no consent to collect points does not exist. */
  points?: unknown;
  /** The separate, unticked-by-default box for promotions. */
  promotions?: unknown;
  /** The version of the words the guest saw next to the two boxes, kept with the consent. */
  textVersion?: unknown;
}
export interface Joined {
  guestId: string;
  /** What the QR holds. */
  code: string;
  /** The secret in the address of the guest's own page. Shown once; only its hash is kept. */
  key: string;
}
export interface GuestView {
  guestId: string;
  firstName: string | null;
  email: string | null;
  code: string;
  joinedAt: number;
  promotions: boolean;
}

const text = (v: unknown, max: number, field: string, words: string): string | null => {
  if (v == null || v === "") return null;
  if (typeof v !== "string") throw new InputError(words, field);
  const t = v.trim();
  if (t.length > max) throw new InputError(words, field);
  return t || null;
};

export async function joinGuest(scope: CompanyScope, sealer: Sealer, input: JoinInput, now = Date.now()): Promise<Joined> {
  if (input.points !== true) throw new InputError("Tick the box to collect points, or leave the card.", "points");
  const firstName = text(input.firstName, 40, "firstName", "Keep the first name to 40 characters.");
  const email = text(input.email, 120, "email", "Keep the email address to 120 characters.");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new InputError("That email address is not right.", "email");
  const version = text(input.textVersion, 40, "textVersion", "Name the version of the words the guest saw.");
  if (!version) throw new InputError("Name the version of the words the guest saw.", "textVersion");
  const id = crypto.randomUUID();
  const code = newCode();
  const key = newKey();
  await scope
    .insertInto("loyalty_guests", {
      id,
      first_name_sealed: firstName ? sealer.seal(firstName, ctx("first_name", id)) : null,
      email_sealed: email ? sealer.seal(email, ctx("email", id)) : null,
      joined_at: now,
      last_activity_at: now,
      closed_at: null,
    })
    .execute();
  const cardId = crypto.randomUUID();
  await scope
    .insertInto("loyalty_cards", {
      id: cardId,
      guest_id: id,
      code_hash: codeHash(code),
      code_sealed: sealer.seal(code, `loyalty_cards.code:${cardId}`),
      key_hash: keyHash(key),
      created_at: now,
    })
    .execute();
  await writeConsent(scope, id, "points", true, version, "page", now);
  await writeConsent(scope, id, "promotions", input.promotions === true, version, "page", now);
  return { guestId: id, code, key };
}

async function writeConsent(
  scope: CompanyScope,
  guestId: string,
  purpose: Purpose,
  given: boolean,
  version: string,
  how: string,
  at: number,
) {
  await scope
    .insertInto("loyalty_consents", {
      id: crypto.randomUUID(),
      guest_id: guestId,
      purpose,
      given: given ? 1 : 0,
      text_version: version,
      how,
      at,
    })
    .execute();
}

/** The guest an address belongs to, from the key in it. Null for anything that is not a live card, so a page answers the same 404. */
export async function guestByKey(scope: CompanyScope, sealer: Sealer, key: unknown, now = Date.now()): Promise<GuestView | null> {
  if (typeof key !== "string" || key.length < 20 || key.length > 80) return null;
  const card = await scope.selectFrom("loyalty_cards").selectAll().where("key_hash", "=", keyHash(key)).executeTakeFirst();
  return card ? view(scope, sealer, card.guest_id, card.id, card.code_sealed, now) : null;
}

/** The guest a scanned code belongs to, for the person at the counter: a first name and nothing else about them. */
export async function guestByCode(
  scope: CompanyScope,
  sealer: Sealer,
  scanned: unknown,
): Promise<{ guestId: string; firstName: string | null } | null> {
  const code = cleanCode(scanned);
  if (!code) return null;
  const card = await scope.selectFrom("loyalty_cards").select("guest_id").where("code_hash", "=", codeHash(code)).executeTakeFirst();
  if (!card) return null;
  const g = await scope
    .selectFrom("loyalty_guests")
    .select(["id", "first_name_sealed", "closed_at"])
    .where("id", "=", card.guest_id)
    .executeTakeFirst();
  if (!g || g.closed_at != null) return null;
  return { guestId: g.id, firstName: g.first_name_sealed ? sealer.open(g.first_name_sealed, ctx("first_name", g.id)) : null };
}

async function view(
  scope: CompanyScope,
  sealer: Sealer,
  guestId: string,
  cardId: string,
  codeSealed: string,
  _now: number,
): Promise<GuestView | null> {
  const g = await scope.selectFrom("loyalty_guests").selectAll().where("id", "=", guestId).executeTakeFirst();
  if (!g || g.closed_at != null) return null;
  return {
    guestId,
    firstName: g.first_name_sealed ? sealer.open(g.first_name_sealed, ctx("first_name", guestId)) : null,
    email: g.email_sealed ? sealer.open(g.email_sealed, ctx("email", guestId)) : null,
    code: sealer.open(codeSealed, `loyalty_cards.code:${cardId}`),
    joinedAt: Number(g.joined_at),
    promotions: await consentOf(scope, guestId, "promotions"),
  };
}

/** Whether the guest's latest word on this purpose is yes. */
export async function consentOf(scope: CompanyScope, guestId: string, purpose: Purpose): Promise<boolean> {
  const rows = await scope
    .selectFrom("loyalty_consents")
    .select(["given", "at"])
    .where("guest_id", "=", guestId)
    .where("purpose", "=", purpose)
    .orderBy("at", "desc")
    .execute();
  return rows[0]?.given === 1;
}

/**
 * The guest changes one of the two choices. Taking the points consent back closes the card and erases the guest; taking the promotions
 * consent back only stops promotions.
 */
export async function setConsent(
  scope: CompanyScope,
  guestId: string,
  purpose: unknown,
  given: unknown,
  textVersion: string,
  how = "page",
  now = Date.now(),
): Promise<void> {
  if (!PURPOSES.includes(purpose as Purpose)) throw new InputError("Choose points or promotions.", "purpose");
  if (typeof given !== "boolean") throw new InputError("Say yes or no.", "given");
  const g = await scope.selectFrom("loyalty_guests").select("closed_at").where("id", "=", guestId).executeTakeFirst();
  if (!g || g.closed_at != null) throw new InputError("That card is closed.");
  if (purpose === "points" && !given) return void (await eraseGuest(scope, guestId, now));
  if (purpose === "points") return; // already given at joining; nothing to add
  await writeConsent(scope, guestId, "promotions", given, textVersion, how, now);
}

/** A guest's replacement card: a new code and key, and the old ones stop working. Shown once. */
export async function replaceCard(
  scope: CompanyScope,
  sealer: Sealer,
  guestId: string,
  now = Date.now(),
): Promise<{ code: string; key: string }> {
  const g = await scope.selectFrom("loyalty_guests").select("closed_at").where("id", "=", guestId).executeTakeFirst();
  if (!g || g.closed_at != null) throw new InputError("That card is closed.");
  const code = newCode();
  const key = newKey();
  await scope.deleteFrom("loyalty_cards").where("guest_id", "=", guestId).execute();
  const cardId = crypto.randomUUID();
  await scope
    .insertInto("loyalty_cards", {
      id: cardId,
      guest_id: guestId,
      code_hash: codeHash(code),
      code_sealed: sealer.seal(code, `loyalty_cards.code:${cardId}`),
      key_hash: keyHash(key),
      created_at: now,
    })
    .execute();
  return { code, key };
}

/** Everything held about a guest, for the guest: the file they ask for. */
export async function exportGuest(scope: CompanyScope, sealer: Sealer, guestId: string) {
  const g = await scope.selectFrom("loyalty_guests").selectAll().where("id", "=", guestId).executeTakeFirst();
  if (!g || g.closed_at != null) throw new InputError("That card is closed.");
  const cards = await scope.selectFrom("loyalty_cards").selectAll().where("guest_id", "=", guestId).execute();
  const consents = await scope.selectFrom("loyalty_consents").selectAll().where("guest_id", "=", guestId).orderBy("at").execute();
  const ledger = await scope.selectFrom("loyalty_ledger").selectAll().where("guest_id", "=", guestId).orderBy("at").execute();
  return {
    guest: {
      firstName: g.first_name_sealed ? sealer.open(g.first_name_sealed, ctx("first_name", guestId)) : null,
      email: g.email_sealed ? sealer.open(g.email_sealed, ctx("email", guestId)) : null,
      joinedAt: Number(g.joined_at),
      lastActivityAt: Number(g.last_activity_at),
    },
    cards: cards.map((c) => ({ code: sealer.open(c.code_sealed, `loyalty_cards.code:${c.id}`), createdAt: Number(c.created_at) })),
    consents: consents.map((c) => ({
      purpose: c.purpose,
      given: c.given === 1,
      textVersion: c.text_version,
      how: c.how,
      at: Number(c.at),
    })),
    ledger: ledger.map((l) => ({
      kind: l.kind,
      units: l.units,
      saleId: l.sale_id,
      rewardId: l.reward_id,
      reason: l.reason,
      at: Number(l.at),
    })),
  };
}

/** Closes a guest: cards, consents, name and email are gone; the empty row and the ledger's counts stay. Safe to do twice. */
export async function eraseGuest(scope: CompanyScope, guestId: string, now = Date.now()): Promise<void> {
  await scope.deleteFrom("loyalty_cards").where("guest_id", "=", guestId).execute();
  await scope.deleteFrom("loyalty_consents").where("guest_id", "=", guestId).execute();
  await scope
    .updateTable("loyalty_guests")
    .set({ first_name_sealed: null, email_sealed: null, closed_at: now })
    .where("id", "=", guestId)
    .where("closed_at", "is", null)
    .execute();
}

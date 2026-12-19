import { createHash, randomInt } from "node:crypto";
import type { CompanyScope } from "@foodcost/db";
import { InputError } from "@foodcost/kitchen";
import type { GiftCardBalance } from "@foodcost/till-contract";

/**
 * Gift cards of the business's own till (till contract 0.8.0). A card is a code on paper or on a phone; Foodcost keeps only a hash of
 * it and the last four characters, so a copy of the database can't be spent. The money is `gift_card_moves`: put on when the card is
 * made, taken off when a till event pays with it, given back when such a sale is refunded. The balance is the sum, never a stored figure.
 *
 * Cards are made in the back office. Selling a card at the till is not built: whether its VAT is due when it is sold or when it is used
 * decides how the till must register the sale, and that is a question for the certifier and the accountant (till ADR 0012).
 */
export const GIFT_CARD_MAX_CENTS = 100_000_00;
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** The code as people type it: capitals and digits only, so spaces, dashes and lower case do not matter. */
export const cleanCode = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]/g, "");
const hashOf = (scope: CompanyScope, code: string) =>
  createHash("sha256")
    .update(`gift-card:${scope.companyId}:${cleanCode(code)}`)
    .digest("hex");
const shown = (code: string) => `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8, 12)}`;

export interface GiftCardRow {
  id: string;
  last4: string;
  balanceCents: number;
  issuedCents: number;
  siteId: string | null;
  expiresAt: number | null;
  voidedAt: number | null;
  note: string | null;
  createdAt: number;
  state: "usable" | "empty" | "voided" | "expired" | "overdrawn";
}

async function balanceOf(scope: CompanyScope, cardId: string): Promise<{ balance: number; issued: number }> {
  const moves = await scope.selectFrom("gift_card_moves").select(["kind", "amount_cents"]).where("card_id", "=", cardId).execute();
  return {
    balance: moves.reduce((n, m) => n + Number(m.amount_cents), 0),
    issued: moves.filter((m) => m.kind === "issued").reduce((n, m) => n + Number(m.amount_cents), 0),
  };
}

const stateOf = (row: { voided_at: number | null; expires_at: number | null }, balance: number, now: number): GiftCardRow["state"] =>
  row.voided_at !== null
    ? "voided"
    : row.expires_at !== null && row.expires_at <= now
      ? "expired"
      : balance < 0
        ? "overdrawn"
        : balance === 0
          ? "empty"
          : "usable";

/** Makes a card with money on it. The code comes back once, here; Foodcost keeps no way to show it again. */
export async function issueGiftCard(
  scope: CompanyScope,
  input: { amountCents: number; siteId?: string | null; expiresAt?: number | null; note?: string | null; userId: string | null },
  now: number,
): Promise<{ id: string; code: string; last4: string }> {
  if (!Number.isInteger(input.amountCents) || input.amountCents < 100)
    throw new InputError("A gift card starts with at least 1.00.", "amountCents");
  if (input.amountCents > GIFT_CARD_MAX_CENTS) throw new InputError("A gift card holds at most 10 000.00.", "amountCents");
  if (input.expiresAt != null && input.expiresAt <= now) throw new InputError("The last day is already past.", "expiresAt");
  const code = Array.from({ length: 12 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  const id = crypto.randomUUID();
  await scope
    .insertInto("gift_cards", {
      id,
      code_hash: hashOf(scope, code),
      last4: code.slice(-4),
      site_id: input.siteId ?? null,
      expires_at: input.expiresAt ?? null,
      voided_at: null,
      note: input.note?.trim() ? input.note.trim().slice(0, 200) : null,
      created_by: input.userId,
      created_at: now,
    })
    .execute();
  await scope
    .insertInto("gift_card_moves", {
      id: crypto.randomUUID(),
      card_id: id,
      kind: "issued",
      amount_cents: input.amountCents,
      site_id: input.siteId ?? null,
      event_id: null,
      note: null,
      at: now,
    })
    .execute();
  return { id, code: shown(code), last4: code.slice(-4) };
}

/** What a till is told about a card; null for a code nobody made. A wrong code gives no hint how close it was. */
export async function checkGiftCard(scope: CompanyScope, code: string, now: number): Promise<GiftCardBalance | null> {
  if (cleanCode(code).length !== 12) return null;
  const card = await scope.selectFrom("gift_cards").selectAll().where("code_hash", "=", hashOf(scope, code)).executeTakeFirst();
  if (!card) return null;
  const { balance } = await balanceOf(scope, card.id);
  const state = stateOf(card, balance, now);
  const reason =
    state === "voided"
      ? "This card was cancelled."
      : state === "expired"
        ? "This card is no longer valid."
        : state === "empty" || state === "overdrawn"
          ? "Nothing is left on this card."
          : null;
  return {
    last4: card.last4,
    balanceCents: Math.max(0, balance),
    expiresAt: card.expires_at === null ? null : Number(card.expires_at),
    usable: state === "usable",
    reason,
  };
}

/**
 * Takes money off a card, or gives it back (`back`), for one payment of a till event. The sale is already signed on the till, so
 * this never refuses a card that turns out short: it records what happened, and the card then shows as overdrawn for a person to see.
 * The same event id again changes nothing.
 */
export async function useGiftCard(
  scope: CompanyScope,
  input: { code: string; amountCents: number; back: boolean; eventId: string; siteId: string | null; at: number },
): Promise<"recorded" | "duplicate" | "unknown"> {
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) return "unknown";
  const card = await scope.selectFrom("gift_cards").select("id").where("code_hash", "=", hashOf(scope, input.code)).executeTakeFirst();
  if (!card) return "unknown";
  const again = await scope.selectFrom("gift_card_moves").select("id").where("event_id", "=", input.eventId).executeTakeFirst();
  if (again) return "duplicate";
  await scope
    .insertInto("gift_card_moves", {
      id: crypto.randomUUID(),
      card_id: card.id,
      kind: input.back ? "refunded" : "redeemed",
      amount_cents: input.back ? input.amountCents : -input.amountCents,
      site_id: input.siteId,
      event_id: input.eventId,
      note: null,
      at: input.at,
    })
    .execute();
  return "recorded";
}

export async function listGiftCards(scope: CompanyScope, now: number): Promise<GiftCardRow[]> {
  const cards = await scope.selectFrom("gift_cards").selectAll().orderBy("created_at", "desc").limit(500).execute();
  const rows: GiftCardRow[] = [];
  for (const c of cards) {
    const { balance, issued } = await balanceOf(scope, c.id);
    rows.push({
      id: c.id,
      last4: c.last4,
      balanceCents: balance,
      issuedCents: issued,
      siteId: c.site_id,
      expiresAt: c.expires_at === null ? null : Number(c.expires_at),
      voidedAt: c.voided_at === null ? null : Number(c.voided_at),
      note: c.note,
      createdAt: Number(c.created_at),
      state: stateOf(c, balance, now),
    });
  }
  return rows;
}

/** Cancels a card: it no longer pays. The money on it is not given anywhere by this; that is a decision for people. */
export async function voidGiftCard(scope: CompanyScope, id: string, now: number): Promise<void> {
  const card = await scope.selectFrom("gift_cards").select(["id", "voided_at"]).where("id", "=", id).executeTakeFirst();
  if (!card) throw new InputError("That gift card is not here.");
  if (card.voided_at !== null) return;
  await scope.updateTable("gift_cards").set({ voided_at: now }).where("id", "=", id).execute();
}

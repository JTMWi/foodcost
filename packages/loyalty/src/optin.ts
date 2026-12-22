import { createHash, randomBytes } from "node:crypto";
import { InputError, type CompanyScope, type Sealer } from "@foodcost/db";
import { CONFIRMED_HOW, consentsOf, logConsent } from "./guests.ts";

/*
 * The double opt-in for special offers (ADR 0040, promotions). Ticking the box, on the join page or on the card, agrees to nothing yet:
 * a mail goes to the address on the card with a link, and the agreement is written to the consent log only when the guest opens that
 * link and presses the button. A stranger who typed someone else's address therefore gets that person no offers. The secret in the link
 * is random and only its hash is kept; a link lives seven days and works once; asking again is allowed every ten minutes.
 */
export const OPTIN_DAYS = 7;
export const OPTIN_RESEND_MIN = 10;

const hash = (secret: string) => createHash("sha256").update(secret).digest("hex");
const DAY = 86_400_000;

export interface OptinMail {
  /** The secret for the link. Shown here once; only its hash is kept. */
  token: string;
  email: string;
  firstName: string | null;
}

/** Starts the second step: a new link for the address on the card. The caller mails it. Refuses a closed card, no address and too many asks. */
export async function startOptIn(scope: CompanyScope, sealer: Sealer, guestId: string, now = Date.now()): Promise<OptinMail> {
  const g = await scope
    .selectFrom("loyalty_guests")
    .select(["id", "email", "first_name", "closed_at"])
    .where("id", "=", guestId)
    .executeTakeFirst();
  if (!g || g.closed_at !== null) throw new InputError("This card is closed.");
  if (g.email === null) throw new InputError("There is no email address on this card, so special offers cannot be sent.");
  if ((await consentsOf(scope, guestId)).promotions) throw new InputError("You already get special offers.");
  const last = await scope
    .selectFrom("loyalty_optins")
    .select("created_at")
    .where("guest_id", "=", guestId)
    .where("confirmed_at", "is", null)
    .orderBy("created_at", "desc")
    .limit(1)
    .executeTakeFirst();
  if (last && now - Number(last.created_at) < OPTIN_RESEND_MIN * 60_000)
    throw new InputError(`We sent you a mail a moment ago. Look in your inbox, or ask again in ${OPTIN_RESEND_MIN} minutes.`);
  await scope.deleteFrom("loyalty_optins").where("guest_id", "=", guestId).execute();
  const token = randomBytes(32).toString("base64url");
  await scope
    .insertInto("loyalty_optins", {
      id: crypto.randomUUID(),
      guest_id: guestId,
      token_hash: hash(token),
      created_at: now,
      expires_at: now + OPTIN_DAYS * DAY,
      confirmed_at: null,
    })
    .execute();
  return {
    token,
    email: sealer.open(g.email, `loyalty_guests.email:${g.id}`),
    firstName: g.first_name === null ? null : sealer.open(g.first_name, `loyalty_guests.first_name:${g.id}`),
  };
}

/** What the card page needs: whether a mail is waiting for an answer, and whether there is an address to send one to. */
export async function optinState(scope: CompanyScope, guestId: string, now = Date.now()): Promise<{ pending: boolean; hasEmail: boolean }> {
  const g = await scope.selectFrom("loyalty_guests").select("email").where("id", "=", guestId).executeTakeFirst();
  const row = await scope
    .selectFrom("loyalty_optins")
    .select("id")
    .where("guest_id", "=", guestId)
    .where("confirmed_at", "is", null)
    .where("expires_at", ">", now)
    .executeTakeFirst();
  return { pending: !!row, hasEmail: !!g && g.email !== null };
}

const waiting = async (scope: CompanyScope, token: string, now: number) => {
  if (!/^[\w-]{20,100}$/.test(token)) return null;
  const row = await scope
    .selectFrom("loyalty_optins")
    .select(["id", "guest_id"])
    .where("token_hash", "=", hash(token))
    .where("confirmed_at", "is", null)
    .where("expires_at", ">", now)
    .executeTakeFirst();
  if (!row) return null;
  const guest = await scope.selectFrom("loyalty_guests").select("closed_at").where("id", "=", row.guest_id).executeTakeFirst();
  return guest && guest.closed_at === null ? row : null;
};

/** Whether this link can still be answered. Reads nothing aloud and writes nothing: a mail scanner opening the link changes nothing. */
export async function optinWaiting(scope: CompanyScope, token: string, now = Date.now()): Promise<boolean> {
  return (await waiting(scope, token, now)) !== null;
}

/** The guest pressed the button: only now the yes is written to the consent log (how `email`), and the link is spent. */
export async function confirmOptIn(scope: CompanyScope, token: string, now = Date.now()): Promise<void> {
  const row = await waiting(scope, token, now);
  if (!row) throw new InputError("This link has been used or has run out. Ask for special offers again on your card.");
  const done = await scope
    .updateTable("loyalty_optins")
    .set({ confirmed_at: now })
    .where("id", "=", row.id)
    .where("confirmed_at", "is", null)
    .executeTakeFirst();
  if (Number(done.numUpdatedRows ?? 0) === 0)
    throw new InputError("This link has been used or has run out. Ask for special offers again on your card.");
  if (!(await consentsOf(scope, row.guest_id)).promotions) await logConsent(scope, row.guest_id, "promotions", true, CONFIRMED_HOW, now);
}

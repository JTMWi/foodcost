import { createHash, randomBytes } from "node:crypto";
import { InputError, type CompanyScope, type Sealer } from "@foodcost/db";
import { guestsWhoAgreed, withdrawConsent } from "./guests.ts";

/*
 * Special offers by mail (ADR 0040, promotions). Only a guest who agreed through the double opt-in (the consent log says `email`) and still
 * holds an open card with an address gets a mailing, and only once per mailing. Every mail carries that guest's own stop link: a random
 * secret of which only the hash is kept, a button on the page behind it (a mail scanner opening the link changes nothing), and no sign-in.
 * Nothing here is sent: `startMailing` makes the records and hands the caller what to queue.
 */
export const MAILING_SUBJECT_MAX = 150;
export const MAILING_BODY_MAX = 5000;
export const MAILING_RECIPIENTS_MAX = 5000;
export const MAILING_LANGUAGES = ["en", "nl", "fr"] as const;
export type MailingLanguage = (typeof MAILING_LANGUAGES)[number];

const hash = (secret: string) => createHash("sha256").update(secret).digest("hex");

export interface MailTarget {
  guestId: string;
  email: string;
  firstName: string | null;
  /** The secret for this guest's stop link. Shown here once; only its hash is kept. */
  token: string;
}

export interface MailingRow {
  id: string;
  subject: string;
  body: string;
  language: string;
  createdAt: number;
  recipients: number;
}

/** The guests a mailing would reach now: agreed, card open, with an address. A count only: nobody is named. */
export async function audienceSize(scope: CompanyScope): Promise<number> {
  const agreed = new Set(await guestsWhoAgreed(scope, "promotions"));
  if (agreed.size === 0) return 0;
  const rows = await scope.selectFrom("loyalty_guests").select(["id", "email"]).where("closed_at", "is", null).execute();
  return rows.filter((g) => g.email !== null && agreed.has(g.id)).length;
}

/** Makes the mailing and one stop link per guest who may get it. The caller queues one mail per target, in the same transaction. */
export async function startMailing(
  scope: CompanyScope,
  sealer: Sealer,
  input: { subject: unknown; body: unknown; language: unknown },
  by: string,
  now = Date.now(),
): Promise<{ id: string; targets: MailTarget[] }> {
  const subject = typeof input.subject === "string" ? input.subject.trim() : "";
  const body = typeof input.body === "string" ? input.body.trim() : "";
  if (!subject) throw new InputError("Write a subject.", "subject");
  if (subject.length > MAILING_SUBJECT_MAX) throw new InputError(`Keep the subject under ${MAILING_SUBJECT_MAX} characters.`, "subject");
  if (!body) throw new InputError("Write what you want to tell your guests.", "body");
  if (body.length > MAILING_BODY_MAX) throw new InputError(`Keep the message under ${MAILING_BODY_MAX} characters.`, "body");
  const language =
    typeof input.language === "string" && (MAILING_LANGUAGES as readonly string[]).includes(input.language) ? input.language : null;
  if (!language) throw new InputError("Choose English, Dutch or French for the words around your message.", "language");

  const agreed = new Set(await guestsWhoAgreed(scope, "promotions"));
  const guests = (
    await scope.selectFrom("loyalty_guests").select(["id", "email", "first_name"]).where("closed_at", "is", null).orderBy("id").execute()
  ).filter((g) => g.email !== null && agreed.has(g.id));
  if (guests.length === 0) throw new InputError("No guest has agreed to special offers yet, so there is nobody to send this to.");
  if (guests.length > MAILING_RECIPIENTS_MAX)
    throw new InputError(`This would go to ${guests.length} guests. One mailing may go to at most ${MAILING_RECIPIENTS_MAX}.`);

  const id = crypto.randomUUID();
  await scope
    .insertInto("loyalty_mailings", { id, subject, body, language, created_by: by, created_at: now, recipients: guests.length })
    .execute();
  const targets: MailTarget[] = [];
  for (const g of guests) {
    const token = randomBytes(32).toString("base64url");
    await scope
      .insertInto("loyalty_mail_sends", {
        id: crypto.randomUUID(),
        mailing_id: id,
        guest_id: g.id,
        token_hash: hash(token),
        created_at: now,
      })
      .execute();
    targets.push({
      guestId: g.id,
      email: sealer.open(g.email!, `loyalty_guests.email:${g.id}`),
      firstName: g.first_name === null ? null : sealer.open(g.first_name, `loyalty_guests.first_name:${g.id}`),
      token,
    });
  }
  return { id, targets };
}

/** The mailings sent so far, newest first. */
export async function listMailings(scope: CompanyScope, limit = 50): Promise<MailingRow[]> {
  const rows = await scope
    .selectFrom("loyalty_mailings")
    .select(["id", "subject", "body", "language", "created_at", "recipients"])
    .orderBy("created_at", "desc")
    .limit(limit)
    .execute();
  return rows.map((r) => ({
    id: r.id,
    subject: r.subject,
    body: r.body,
    language: r.language,
    createdAt: Number(r.created_at),
    recipients: r.recipients,
  }));
}

const sendOf = async (scope: CompanyScope, token: string) => {
  if (!/^[\w-]{20,100}$/.test(token)) return null;
  const row = await scope
    .selectFrom("loyalty_mail_sends")
    .select(["id", "guest_id"])
    .where("token_hash", "=", hash(token))
    .executeTakeFirst();
  if (!row) return null;
  const guest = await scope.selectFrom("loyalty_guests").select("closed_at").where("id", "=", row.guest_id).executeTakeFirst();
  return guest && guest.closed_at === null ? row : null;
};

/** Whether this stop link still belongs to an open card. Writes nothing: a mail scanner opening the link changes nothing. */
export async function stopLinkValid(scope: CompanyScope, token: string): Promise<boolean> {
  return (await sendOf(scope, token)) !== null;
}

/** The guest pressed the button: offers stop (the consent log says so). A second press changes nothing more. */
export async function stopOffers(scope: CompanyScope, token: string, now = Date.now()): Promise<void> {
  const row = await sendOf(scope, token);
  if (!row) throw new InputError("This link is no longer valid.");
  await withdrawConsent(scope, row.guest_id, "promotions", "email", now);
}

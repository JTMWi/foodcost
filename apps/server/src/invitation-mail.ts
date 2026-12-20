import type { Mailer } from "@foodcost/mail";
import { LANGUAGES } from "@foodcost/auth";
import { withCompany, type Db } from "@foodcost/db";
import { pushLanguage, S, sayText } from "@foodcost/push";

/*
 * The mail that goes with an invitation, and a note of how it went (table `invitation_mail`, shown on the Team screen). The link on the
 * screen always works; the mail is a courtesy. It is written in the language chosen for it: the one the inviter picked, else the inviter's
 * own (`app.language`), as the invited person has no account yet. The texts are in the push catalogues (`texts-nl.ts`, `texts-fr.ts`).
 */
export type InviteLanguage = (typeof LANGUAGES)[number];
export const inviteLanguageOf = (value: unknown): InviteLanguage | null =>
  typeof value === "string" && (LANGUAGES as readonly string[]).includes(value) ? (value as InviteLanguage) : null;

/** How the mail of an invitation went: `off` = this server has no mail host, `unknown` = nothing noted (made before this, or before a host was set). */
export interface InviteMailView {
  status: "sent" | "failed" | "off" | "unknown";
  reason: string | null;
  language: string | null;
  at: number | null;
}

export function inviteMailText(language: string, o: { inviter: string; company: string; product: string; url: string }) {
  const values = { inviter: o.inviter, company: o.company, product: o.product };
  return {
    subject: sayText(language, S("{{product}}: {{inviter}} invited you to {{company}}", values)),
    text: [
      sayText(language, S("{{inviter}} invited you to join {{company}} on {{product}}.", values)),
      sayText(language, S("Open this link to set up your account:")),
      o.url,
      sayText(language, S("If you did not expect this, you can ignore this mail.")),
    ].join("\n\n"),
  };
}

/** The language for an invitation: the one asked for, else the person who invites. */
export async function inviteLanguage(db: Db, companyId: string, inviterUserId: string, asked: unknown): Promise<InviteLanguage> {
  const chosen = inviteLanguageOf(asked);
  if (chosen) return chosen;
  const own = await withCompany(db, companyId, (s) => pushLanguage(s, inviterUserId));
  return inviteLanguageOf(own) ?? "en";
}

/** Sends the mail and notes how it went. Never throws: a mail that fails is a note, not an error. */
export async function sendInvitationMail(
  db: Db,
  mailer: Mailer,
  o: { companyId: string; id: string; email: string; inviter: string; company: string; product: string; url: string; language: string },
): Promise<InviteMailView> {
  const at = Date.now();
  let reason: string | null = null;
  try {
    const mail = inviteMailText(o.language, o);
    await mailer.send({ to: o.email, subject: mail.subject, text: mail.text });
  } catch (e) {
    reason = (mailer.last?.()?.reason ?? (e as Error).message ?? "").slice(0, 300) || "The mail host did not take the mail.";
  }
  const status = reason === null ? "sent" : "failed";
  await withCompany(db, o.companyId, async (s) => {
    await s.deleteFrom("invitation_mail").where("id", "=", o.id).execute();
    await s.insertInto("invitation_mail", { id: o.id, language: o.language, status, reason, at }).execute();
  });
  return { status, reason, language: o.language, at };
}

/** What was noted for these invitations, by invitation id. */
export async function inviteMailOf(db: Db, companyId: string, ids: string[], mailOn: boolean): Promise<Map<string, InviteMailView>> {
  const rows = ids.length
    ? await withCompany(db, companyId, (s) =>
        s.selectFrom("invitation_mail").select(["id", "language", "status", "reason", "at"]).where("id", "in", ids).execute(),
      )
    : [];
  const noted = new Map(rows.map((r) => [r.id, r]));
  return new Map(
    ids.map((id) => {
      const r = noted.get(id);
      return [
        id,
        r
          ? { status: r.status, reason: r.reason, language: r.language, at: r.at }
          : { status: mailOn ? "unknown" : "off", reason: null, language: null, at: null },
      ] as const;
    }),
  );
}

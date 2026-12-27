import type { Hono } from "hono";
import { audienceSize, listMailings, startMailing, type MailingLanguage } from "@foodcost/loyalty";
import { InputError, type Sealer } from "@foodcost/db";
import { queueMail } from "@foodcost/roster";
import { type Env, type Kit } from "./route-kit.ts";
import { mailingMail } from "./loyalty-mail-texts.ts";

/**
 * Special offers by mail (ADR 0040, promotions): the staff side. A mailing goes only to guests who agreed in the second step and still hold
 * an open card with an address; each mail carries that guest's own stop link (`/api/guest/stop/...`, in `loyalty-page-routes.ts`). Sending
 * is one button and cannot be taken back, so it needs `loyalty write` and the password again, and it is written to the security log. The
 * list says how many guests it went to, never who. Where the server has no mail, the screen says so and nothing can be sent.
 */
export function loyaltyMailingRoutes(app: Hono<Env>, k: Kit, sealer: Sealer | null) {
  const { allowed, refuse, run, body, passwordAgain, log } = k;

  app.get("/loyalty/mailings", async (c) => {
    if (!allowed(c, "loyalty", "write")) return refuse(c);
    return c.json(
      await run(c, async (s) => ({
        mailOn: k.mailer !== null && sealer !== null,
        audience: await audienceSize(s),
        mailings: await listMailings(s),
      })),
    );
  });

  app.post("/loyalty/mailings", async (c) => {
    if (!allowed(c, "loyalty", "write")) return refuse(c);
    const again = passwordAgain(c);
    if (again) return again;
    const input = await body<Record<string, unknown>>(c);
    if (k.mailer === null || sealer === null)
      throw new InputError("This install cannot send mail yet. Ask whoever runs the server to set up mail.");
    const companyId = c.get("member").companyId;
    const by = c.get("member").userId;
    const row = await k.db.kysely.selectFrom("companies").select("name").where("id", "=", companyId).executeTakeFirst();
    const name = row?.name ?? "";
    const out = await run(c, async (s) => {
      const made = await startMailing(s, sealer, { subject: input.subject, body: input.body, language: input.language }, by);
      const lang = input.language as MailingLanguage;
      for (const t of made.targets) {
        const mail = mailingMail(lang, {
          business: name,
          firstName: t.firstName,
          subject: String(input.subject).trim(),
          message: String(input.body).trim(),
          stopLink: `${k.baseURL}/api/guest/stop/${encodeURIComponent(companyId)}/${encodeURIComponent(t.token)}${lang === "en" ? "" : `?lang=${lang}`}`,
        });
        await queueMail(s, {
          staffId: null,
          to: t.email,
          subject: mail.subject,
          body: mail.body,
          kind: "loyalty",
          key: `loyalty-mailing:${made.id}:${t.token.slice(0, 16)}`,
        });
      }
      return { id: made.id, sent: made.targets.length };
    });
    await log(c, "loyalty.mailing_sent", { count: out.sent });
    return c.json(out, 201);
  });
}

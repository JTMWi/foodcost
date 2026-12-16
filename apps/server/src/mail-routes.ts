import type { Hono } from "hono";
import { InputError } from "@foodcost/db";
import { isAddress } from "@foodcost/mail";
import { mailSettings, outboxFigures, setMailOptOut, setMailSettings, staffOfUser } from "@foodcost/roster";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Mail about the roster (ADR 0025). The owner or admin (`settings write`) switches it on for the business and sees
 * what is waiting or failed; every person can ask for no mail. The mail host itself is a server setting.
 */
export function mailRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run, body, passwordAgain, log } = k;

  app.get("/mail/settings", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const { settings, figures } = await run(c, async (s) => ({ settings: await mailSettings(s), figures: await outboxFigures(s) }));
    return c.json({
      hostSet: k.mailer !== null,
      enabled: settings.enabled,
      published: settings.published,
      timeoff: settings.timeoff,
      optedOut: settings.optOut.length,
      ...figures,
    });
  });
  app.put("/mail/settings", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const input = await body<{ enabled?: unknown; published?: unknown; timeoff?: unknown }>(c);
    if (input.enabled === true && !k.mailer)
      throw new InputError(
        "This server has no mail host yet. Whoever runs the server sets one in the back office, Server settings (SMTP_HOST), then you can switch mail on.",
        "enabled",
      );
    const settings = await run(c, (s) => setMailSettings(s, input));
    await log(c, "mail.settings", { enabled: settings.enabled });
    return c.json({ enabled: settings.enabled, published: settings.published, timeoff: settings.timeoff });
  });
  /** One test mail to the person who asks, straight to the mail host (not through the queue), after the password again. */
  app.post("/mail/test", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const again = passwordAgain(c);
    if (again) return again;
    if (!k.mailer) throw new InputError("This server has no mail host yet (SMTP_HOST).");
    const to = c.get("session")?.email;
    if (!isAddress(to)) throw new InputError("Your login has no email address to send the test to.");
    try {
      await k.mailer.send({
        to,
        subject: `${k.productName}: test mail`,
        text: "This is a test. If you can read it, mail from this server works.",
      });
    } catch (e) {
      await log(c, "mail.test_failed");
      throw new InputError(
        `The mail host did not take the test mail: ${(e as Error).message.replace(/\s+/g, " ").slice(0, 200)}`,
        undefined,
        {
          key: "The mail host did not take the test mail: {{v1}}",
          values: { v1: (e as Error).message.replace(/\s+/g, " ").slice(0, 200) },
        },
      );
    }
    await log(c, "mail.test");
    return c.json({ sentTo: to });
  });

  /** A person's own choice: no mail about their shifts. Found from the login, never from an id in the request. */
  app.get("/my/mail", async (c) => {
    return c.json(
      await run(c, async (s) => {
        const person = await staffOfUser(s, c.get("member").userId);
        if (!person) return { me: null };
        const settings = await mailSettings(s);
        return {
          me: { id: person.id, name: person.name },
          serverOn: settings.enabled && k.mailer !== null,
          hasEmail: Boolean((await s.selectFrom("staff").select("email").where("id", "=", person.id).executeTakeFirst())?.email?.trim()),
          optedOut: settings.optOut.includes(person.id),
        };
      }),
    );
  });
  app.put("/my/mail", async (c) => {
    const input = await body<{ optOut?: unknown }>(c);
    if (typeof input.optOut !== "boolean") throw new InputError("Choose whether you want mail.", "optOut");
    return c.json(
      await run(c, async (s) => {
        const person = await staffOfUser(s, c.get("member").userId);
        if (!person) throw new InputError("Your login isn't linked to a person in the staff list yet. Ask your manager to link it.", "me");
        await setMailOptOut(s, person.id, input.optOut as boolean);
        return { optedOut: input.optOut };
      }),
    );
  });
}

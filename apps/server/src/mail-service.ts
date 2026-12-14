import type { Db } from "@foodcost/db";
import { withCompany } from "@foodcost/db";
import type { Mailer } from "@foodcost/mail";
import { claimDue, markFailed, markSent, pruneOutbox } from "@foodcost/roster";

/**
 * Sends the mail that is due (ADR 0025). Each business is read in a transaction of its own that only claims the
 * mail; the sending happens between two transactions, so a slow mail host holds nothing. A failure is kept short
 * and plain: never the password, never what the host wrote back beyond one line.
 */
export async function sendDueMail(
  db: Db,
  mailer: Mailer,
  log: (what: string, detail?: unknown) => void,
  now = Date.now(),
): Promise<{ sent: number; retry: number; failed: number }> {
  const total = { sent: 0, retry: 0, failed: 0 };
  for (const { id } of await db.kysely.selectFrom("companies").select("id").execute()) {
    const due = await withCompany(db, id, (s) => claimDue(s, now));
    for (const mail of due) {
      try {
        await mailer.send({ to: mail.to, subject: mail.subject, text: mail.body });
        await withCompany(db, id, (s) => markSent(s, mail.id, Date.now()));
        total.sent++;
      } catch (e) {
        const result = await withCompany(db, id, (s) => markFailed(s, mail, (e as Error).message, Date.now()));
        total[result]++;
        log("warning", `Mail to a person of company ${id} could not be sent (${result}): ${(e as Error).message.slice(0, 200)}`);
      }
    }
  }
  return total;
}

/** Once a minute, and once an hour the old rows go. */
export function startMailSender(db: Db, mailer: Mailer, log: (what: string, detail?: unknown) => void): () => void {
  let running = false;
  let ticks = 0;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void (async () => {
      try {
        await sendDueMail(db, mailer, log);
        if (++ticks % 60 === 0)
          for (const { id } of await db.kysely.selectFrom("companies").select("id").execute())
            await withCompany(db, id, (s) => pruneOutbox(s));
      } catch (e) {
        log("warning", `Mail sending failed: ${(e as Error).message}`);
      } finally {
        running = false;
      }
    })();
  }, 60_000);
  timer.unref();
  return () => clearInterval(timer);
}

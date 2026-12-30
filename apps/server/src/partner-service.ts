import { withCompany, type Db, type Sealer } from "@foodcost/db";
import { prunePartnerDeliveries, sendDue, type PartnerPost } from "@foodcost/partners";

type Log = (what: string, detail?: unknown) => void;

/**
 * Sends what is queued for partners (ADR 0049) every 15 seconds, between transactions, and clears the log once an hour. A round that
 * is still running is not started twice. Without a seal key no secret can be opened, so nothing is sent.
 */
export function startPartnerSender(db: Db, sealer: Sealer | null, log: Log, post?: PartnerPost): () => void {
  if (!sealer) return () => {};
  let running = false;
  let ticks = 0;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void (async () => {
      try {
        const done = await sendDue(db, sealer, post);
        if (done.failed) log("partners", { sent: done.sent, failed: done.failed });
        if (++ticks % 240 === 0)
          for (const { id } of await db.kysely.selectFrom("companies").select("id").execute())
            await withCompany(db, id, (s) => prunePartnerDeliveries(s));
      } catch (e) {
        log("warning", `Telling partners failed: ${(e as Error).message}`);
      } finally {
        running = false;
      }
    })();
  }, 15_000);
  timer.unref();
  return () => clearInterval(timer);
}

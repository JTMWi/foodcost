import { getCompanyApps, type StartApp } from "@foodcost/auth";
import { withCompany, type Db } from "@foodcost/db";
import { expireIdle } from "@foodcost/loyalty";

/**
 * The scheduled look at loyalty cards (ADR 0040): a card with no visit for the months the business chose loses its points and closes,
 * and what the guest gave is blanked. Every six hours, for each business that has loyalty on; each business is its own transaction.
 * The first run is fifteen minutes after the start, so a restart loop does not hurry it.
 */
export async function expireAllIdle(db: Db, startApp: StartApp, now = Date.now()): Promise<number> {
  let closed = 0;
  for (const { id } of await db.kysely.selectFrom("companies").select("id").execute()) {
    closed += await withCompany(db, id, async (s) => ((await getCompanyApps(s, startApp)).loyalty ? expireIdle(s, now) : 0));
  }
  return closed;
}

export function startLoyaltyExpiry(db: Db, startApp: StartApp, log: (what: string, detail?: unknown) => void): () => void {
  let running = false;
  const run = () => {
    if (running) return;
    running = true;
    expireAllIdle(db, startApp)
      .then((n) => {
        if (n) log("loyalty-expired", { cards: n });
      })
      .catch((e: unknown) => log("warning", `Closing idle loyalty cards failed: ${(e as Error).message}`))
      .finally(() => {
        running = false;
      });
  };
  const first = setTimeout(run, 15 * 60_000);
  const timer = setInterval(run, 6 * 3600_000);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}

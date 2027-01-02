import { getCompanyApps, type StartApp } from "@foodcost/auth";
import { withCompany, type Db } from "@foodcost/db";
import { pruneReadings } from "@foodcost/foodsafety";

/**
 * The scheduled clean-up of temperature readings (ADR 0051): readings older than the months the business keeps them are removed; an issue keeps its
 * own figure and time. Every six hours, for each business with food safety (and stock) on; each business is its own transaction. The first run is
 * twenty minutes after the start, so a restart loop does not hurry it.
 */
export async function pruneAllReadings(db: Db, startApp: StartApp, now = Date.now()): Promise<number> {
  let removed = 0;
  for (const { id } of await db.kysely.selectFrom("companies").select("id").execute()) {
    removed += await withCompany(db, id, async (s) => {
      const apps = await getCompanyApps(s, startApp);
      return apps.stock && apps.foodsafety ? pruneReadings(s, now) : 0;
    });
  }
  return removed;
}

export function startReadingPruning(db: Db, startApp: StartApp, log: (what: string, detail?: unknown) => void): () => void {
  let running = false;
  const run = () => {
    if (running) return;
    running = true;
    pruneAllReadings(db, startApp)
      .then((n) => {
        if (n) log("food-safety-pruned", { readings: n });
      })
      .catch((e: unknown) => log("warning", `Removing old temperature readings failed: ${(e as Error).message}`))
      .finally(() => {
        running = false;
      });
  };
  const first = setTimeout(run, 20 * 60_000);
  const timer = setInterval(run, 6 * 3600_000);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}

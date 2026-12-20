import { getCompanyApps, type StartApp } from "@foodcost/auth";
import type { Db } from "@foodcost/db";
import { withCompany } from "@foodcost/db";
import { makeRepeatedTasks } from "@foodcost/tasks";

/**
 * Makes the day's tasks for the rules that repeat (migration 0082), for each business that uses tasks. Once a minute is cheap: a
 * business with no rules costs one small read, and a day is made only once per rule. Each business is its own transaction.
 */
export async function makeAllRepeatedTasks(db: Db, startApp: StartApp, now = Date.now()): Promise<number> {
  let made = 0;
  for (const { id } of await db.kysely.selectFrom("companies").select("id").execute()) {
    made += await withCompany(db, id, async (s) => {
      if (!(await getCompanyApps(s, startApp)).tasks) return 0;
      return makeRepeatedTasks(s, { userId: null, source: "system", batchId: `repeat-${id}-${now}`, now }, now);
    });
  }
  return made;
}

export function startTaskRepeats(db: Db, startApp: StartApp, log: (what: string, detail?: unknown) => void): () => void {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    makeAllRepeatedTasks(db, startApp)
      .catch((e: unknown) => log("warning", `Making the repeating tasks failed: ${(e as Error).message}`))
      .finally(() => {
        running = false;
      });
  }, 60_000);
  timer.unref();
  return () => clearInterval(timer);
}

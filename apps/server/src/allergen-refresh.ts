import type { Db } from "@foodcost/db";
import { refreshAllAllergens } from "@foodcost/importer";
import { tellAllergenCheckers } from "./kitchen-pushes.ts";

/**
 * The scheduled look at Open Food Facts for the barcodes of checked ingredients (ADR 0028). Every six hours, a few records at a time
 * for a business that has the allergen display on; a record is asked about again only once it is 30 days old. It only ever puts the
 * re-check mark on an ingredient: no list is changed. The first run is twenty minutes after the start, so a restart loop does not
 * hurry the service. When it put the mark on ingredients, the people who may confirm allergens are told how many (ADR 0033, phase 4).
 */
export function startAllergenRefresh(db: Db, log: (what: string, detail?: unknown) => void): () => void {
  let running = false;
  const run = () => {
    if (running) return;
    running = true;
    const at = Date.now();
    void refreshAllAllergens(db, { pauseMs: 1500, now: at })
      .then(async (out) => {
        const asked = Object.values(out).reduce((n, r) => n + r.asked, 0);
        if (asked) log("allergen-records", out);
        for (const [companyId, r] of Object.entries(out)) await tellAllergenCheckers(db, companyId, r.marked, at);
      })
      .catch((e: Error) => log("warning", `The allergen record check failed: ${e.message}`))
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

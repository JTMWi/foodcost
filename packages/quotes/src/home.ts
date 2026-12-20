import type { CompanyScope } from "@foodcost/db";
import { addDays, shownStatus } from "./quotes.ts";

/** What Home says about quotes: counts only, never a price or a customer's name. */
export interface QuotesHome {
  /** Sent and neither answered nor out of date. */
  waiting: number;
  /** Accepted and not finished. */
  accepted: number;
  /** Of those, events within the next seven days. */
  soon: number;
}

/** Counts for Home; null when there is nothing to say. */
export async function quotesHome(scope: CompanyScope, today: string): Promise<QuotesHome | null> {
  const rows = await scope.selectFrom("quotes").select(["status", "valid_until", "event_day"]).execute();
  const week = addDays(today, 7);
  let waiting = 0;
  let accepted = 0;
  let soon = 0;
  for (const r of rows) {
    const status = shownStatus(r.status, r.valid_until, today);
    if (status === "sent") waiting++;
    if (status === "accepted") {
      accepted++;
      if (r.event_day != null && r.event_day >= today && r.event_day <= week) soon++;
    }
  }
  return waiting + accepted > 0 ? { waiting, accepted, soon } : null;
}

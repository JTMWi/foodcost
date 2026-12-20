import type { CompanyScope } from "@foodcost/db";
import { eraseGuest } from "./guests.ts";
import { expirePoints } from "./ledger.ts";
import { getProgram, monthsMs } from "./program.ts";

/**
 * What runs once a night for a business (ADR 0039): unused points expire, then guests with no activity for the idle time are erased.
 * Guests with an email are warned 30 days before by the mail step of a later phase; until then the erasure happens without a warning,
 * so this stays unwired from the server until that step exists.
 */
export async function nightly(scope: CompanyScope, now = Date.now()): Promise<{ expired: number; erased: number }> {
  const program = await getProgram(scope);
  const expired = await expirePoints(scope, now, program);
  const idle = await scope
    .selectFrom("loyalty_guests")
    .select("id")
    .where("closed_at", "is", null)
    .where("last_activity_at", "<", now - monthsMs(program.accountIdleMonths))
    .execute();
  for (const g of idle) await eraseGuest(scope, g.id, now);
  return { expired, erased: idle.length };
}

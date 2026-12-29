import type { CompanyScope } from "@foodcost/db";
import { queuePush, S } from "@foodcost/push";
import { bookingFigures } from "@foodcost/rental";
import { said } from "@foodcost/roster";

/*
 * The notification of RentOut (ADR 0044, phase 5): one push each morning to whoever writes rentals, with how many
 * returns are due that day and how many are late. Counts only: never a customer, an item, a price or a time (the
 * screen says that). Like the others it is queued once, from a key that holds its day, and only while it is still news.
 */

/** The morning, on the wall clock of the first place: the minute of the day it goes out. */
export const RENT_MORNING_MIN = 8 * 60;
/** How long after its moment it is still worth telling (as in the roster's timed notifications). */
const FRESH_MIN = 30;

/** The day and the minute of the day on the first place's wall clock (UTC where there is no place yet). */
async function placeClock(scope: CompanyScope, now: number): Promise<{ day: string; minute: number }> {
  const site = await scope.selectFrom("sites").select("time_zone").orderBy("created_at").executeTakeFirst();
  const timeZone = site?.time_zone ?? "UTC";
  const day = new Date(now).toLocaleDateString("sv-SE", { timeZone });
  const [h, m] = new Date(now).toLocaleTimeString("sv-SE", { timeZone, hour12: false }).split(":");
  return { day, minute: Number(h) * 60 + Number(m) };
}

/**
 * "Returns due today" to whoever may write rentals, from 08:00 on the place's clock for half an hour, only when something is due
 * or late. One push per person and day, so a second look in the same window queues nothing.
 */
export async function queueReturnsDuePushes(scope: CompanyScope, renters: string[], now = Date.now()): Promise<number> {
  if (renters.length === 0) return 0;
  const { day, minute } = await placeClock(scope, now);
  if (minute < RENT_MORNING_MIN || minute >= RENT_MORNING_MIN + FRESH_MIN) return 0;
  const { returnsToday: due, overdue } = await bookingFigures(scope, now);
  if (due === 0 && overdue === 0) return 0;
  const title = S("Returns due");
  const text =
    due > 0 && overdue > 0
      ? S("{{due}} due back today and {{overdue}} late.", { due, overdue })
      : due > 0
        ? due === 1
          ? S("1 return is due today.")
          : S("{{count}} returns are due today.", { count: due })
        : overdue === 1
          ? S("1 item is late coming back.")
          : S("{{count}} items are late coming back.", { count: overdue });
  let n = 0;
  for (const userId of renters) {
    const queued = await queuePush(
      scope,
      { userId, kind: "rentdue", ...said(title, text), url: "/rent/", tag: "rentdue", key: `rentdue:${day}:${userId}` },
      now,
    );
    if (queued) n++;
  }
  return n;
}

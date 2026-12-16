import type { CompanyScope } from "@foodcost/db";
import { queuePush, remindersSet, S } from "@foodcost/push";
import { lateMinutes } from "./board.ts";
import { clockEvents, sessionsOf } from "./clock.ts";
import { momentOf } from "./local.ts";
import { firstName, said, tellStaff } from "./pushbox.ts";
import type { Reach } from "./scope.ts";
import { readTold, type Told } from "./shifts.ts";
import { addDays } from "./time.ts";

/*
 * Notifications that follow the clock (ADR 0033, phase 3). Nothing happens in the app at these moments, so the
 * server asks here once a minute. Each one is queued once (its key holds the shift and its start) and only while it
 * is still news: a server that was down over a start does not send yesterday's reminders when it comes back.
 */
/** How long after its moment something is still worth telling. */
export const FRESH_MIN = 30;
const MIN = 60_000;

interface Near extends Told {
  id: string;
  /** The moments it starts and ends, on the site's own clock. */
  startAt: number;
  endAt: number;
}
/** What staff were told about the days around now, with a person on it. */
async function shiftsNear(scope: CompanyScope, now: number): Promise<Near[]> {
  const today = new Date(now).toISOString().slice(0, 10);
  // A told shift can sit on a row that was since moved in a draft: a week either side finds those too.
  const rows = await scope
    .selectFrom("shifts")
    .select(["id", "told"])
    .where("told", "is not", null)
    .where("day", ">=", addDays(today, -8))
    .where("day", "<=", addDays(today, 8))
    .execute();
  const zones = new Map((await scope.selectFrom("sites").select(["id", "time_zone"]).execute()).map((s) => [s.id, s.time_zone] as const));
  const out: Near[] = [];
  for (const r of rows) {
    const told = readTold(r.told);
    if (!told || !told.staffId || told.day < addDays(today, -1) || told.day > addDays(today, 1)) continue;
    const zone = zones.get(told.siteId) ?? "UTC";
    out.push({ ...told, id: r.id, startAt: momentOf(told.day, told.startMin, zone), endAt: momentOf(told.day, told.endMin, zone) });
  }
  return out;
}
const soon = (minutes: number) =>
  minutes >= 115 ? "2 hours" : minutes >= 55 ? "1 hour" : `${Math.max(5, Math.round(minutes / 5) * 5)} minutes`;

/**
 * "Your shift starts in ..." for everyone who picked a reminder (off until they do), from that long before the
 * start until the start. It says how long, never the hour or the place: the person knows their shift.
 */
export async function queueShiftReminders(scope: CompanyScope, now = Date.now()): Promise<number> {
  const wanted = await remindersSet(scope);
  if (wanted.length === 0) return 0;
  const people = await scope
    .selectFrom("staff")
    .select(["id", "user_id"])
    .where(
      "user_id",
      "in",
      wanted.map((w) => w.userId),
    )
    .where("archived_at", "is", null)
    .execute();
  const shifts = await shiftsNear(scope, now);
  const today = new Date(now).toISOString().slice(0, 10);
  const absences = await scope.selectFrom("shift_absences").select(["staff_id", "day"]).where("day", ">=", addDays(today, -1)).execute();
  const absent = new Set(absences.map((a) => `${a.staff_id}|${a.day}`));
  let queued = 0;
  for (const w of wanted) {
    const staff = people.find((p) => p.user_id === w.userId);
    if (!staff) continue;
    for (const s of shifts) {
      if (s.staffId !== staff.id || now >= s.startAt || now < s.startAt - w.minutes * MIN || absent.has(`${staff.id}|${s.day}`)) continue;
      const ok = await queuePush(
        scope,
        {
          userId: w.userId,
          kind: "reminder",
          title: "Shift reminder",
          body: `Your shift starts in ${soon((s.startAt - now) / MIN)}.`,
          url: "/shifts/#my",
          key: `reminder:${s.id}:${s.startAt}:${w.userId}`,
          tag: `reminder:${s.id}`.slice(0, 60),
        },
        now,
      );
      if (ok) queued++;
    }
  }
  return queued;
}

/** Someone who may correct the clock, and the sites they look after (`reach.sites` empty or `all`: every site). */
export interface ClockWatcher {
  userId: string;
  reach: Reach;
}
/**
 * "Bob has not clocked in" for the people who correct the clock at that site, once the day board would call the
 * person late (the business's own limit, `lateMinutes`). Only in a business that uses the clock: where nobody clocked
 * in for two weeks, a missing clock-in means nothing. Never to the person themself, never for someone marked absent.
 */
export async function queueNotClockedIn(scope: CompanyScope, watchers: readonly ClockWatcher[], now = Date.now()): Promise<number> {
  if (watchers.length === 0) return 0;
  const late = await lateMinutes(scope);
  const due = (await shiftsNear(scope, now)).filter((s) => {
    const lateAt = s.startAt + late * MIN;
    return now >= lateAt && now < lateAt + FRESH_MIN * MIN && now < s.endAt;
  });
  if (due.length === 0) return 0;
  const today = new Date(now).toISOString().slice(0, 10);
  const events = await clockEvents(scope, { from: addDays(today, -15), to: addDays(today, 1) });
  if (events.length === 0) return 0;
  const sessions = sessionsOf(events);
  const absences = await scope.selectFrom("shift_absences").select(["staff_id", "day"]).where("day", ">=", addDays(today, -1)).execute();
  let queued = 0;
  for (const s of due) {
    const staffId = s.staffId!;
    if (absences.some((a) => a.staff_id === staffId && a.day === s.day)) continue;
    // In, or was in today: the board would not call them late either.
    if (sessions.some((x) => x.staffId === staffId && (x.day === s.day || (x.outAt === null && !x.abandoned)))) continue;
    const person = await scope
      .selectFrom("staff")
      .select(["display_name", "user_id", "archived_at"])
      .where("id", "=", staffId)
      .executeTakeFirst();
    if (!person || person.archived_at != null) continue;
    for (const w of watchers) {
      if (w.userId === person.user_id) continue;
      if (!w.reach.all && w.reach.sites.length > 0 && !w.reach.sites.includes(s.siteId)) continue;
      const ok = await queuePush(
        scope,
        {
          userId: w.userId,
          kind: "notclocked",
          ...said(S("Not clocked in"), S("{{name}} has not clocked in. {{date}}.", { name: firstName(person.display_name), date: s.day })),
          url: "/shifts/#clock",
          key: `notclocked:${s.id}:${s.startAt}:${w.userId}`,
          tag: `notclocked:${s.id}`.slice(0, 60),
        },
        now,
      );
      if (ok) queued++;
    }
  }
  return queued;
}

/** The answer to a request for an open shift that was a no. (A yes is a change to the roster: the publish tells.) */
export async function queueRequestRefusedPush(
  scope: CompanyScope,
  requestId: string,
  byUserId: string | null,
  now = Date.now(),
): Promise<boolean> {
  const row = await scope
    .selectFrom("shift_requests")
    .select(["shift_id", "staff_id", "status"])
    .where("id", "=", requestId)
    .executeTakeFirst();
  if (!row || row.status !== "refused") return false;
  const shift = await scope.selectFrom("shifts").select(["day", "told"]).where("id", "=", row.shift_id).executeTakeFirst();
  if (!shift) return false;
  const day = readTold(shift.told)?.day ?? shift.day;
  return tellStaff(
    scope,
    row.staff_id,
    "published",
    {
      ...said(S("Open shift"), S("You did not get the open shift of {{date}}.", { date: day })),
      key: `request:${requestId}:no`,
      tag: `request:${requestId}`.slice(0, 60),
    },
    now,
    byUserId,
  );
}

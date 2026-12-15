import type { CompanyScope } from "@foodcost/db";
import { queuePush, type NotifyKind } from "@foodcost/push";
import type { PublishedPayload } from "./publish.ts";
import { mayPlan, personInReach, type Reach } from "./scope.ts";
import { readTold } from "./shifts.ts";
import { weekdayOf } from "./time.ts";

/*
 * Notifications on the phone about the roster (ADR 0033, phase 1). Decided here, next to the mail about the same
 * thing (`mailbox.ts`) and inside the same transaction; the server sends from `push_outbox` later. A notification
 * shows on a locked screen, so it carries counts and days only: never a time, a site, a note or a reason, and of
 * other people only a colleague's first name on a swap. The app says the rest once it is open. `queuePush` itself
 * does nothing while the business has notifications off, the person has no phone or switched the kind off.
 */
const MY_SHIFTS = "/shifts/#my";
const ASKS = "/shifts/#roster/asks";
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const pushDay = (day: string) => `${WEEKDAYS[weekdayOf(day)]} ${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;
const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;
/** The first word of a name: enough to know which colleague, and no more on a locked screen. */
export const firstName = (name: string) => name.trim().split(/\s+/)[0] || "A colleague";

/** The login of a person on the staff list; null for someone without one or who left. */
async function loginOf(scope: CompanyScope, staffId: string): Promise<{ userId: string; name: string } | null> {
  const row = await scope
    .selectFrom("staff")
    .select(["user_id", "display_name", "archived_at"])
    .where("id", "=", staffId)
    .executeTakeFirst();
  if (!row || row.archived_at != null || !row.user_id) return null;
  return { userId: row.user_id, name: row.display_name };
}
/**
 * Queues one notification for a person on the staff list, found by their login. `notUserId`: whoever did it, who is
 * not told what they just did themselves.
 */
export async function tellStaff(
  scope: CompanyScope,
  staffId: string,
  kind: NotifyKind,
  message: { title: string; body: string; key: string; tag: string; url?: string },
  now: number,
  notUserId: string | null = null,
): Promise<boolean> {
  const who = await loginOf(scope, staffId);
  if (!who || who.userId === notUserId) return false;
  return queuePush(scope, { userId: who.userId, kind, ...message, url: message.url ?? MY_SHIFTS }, now);
}
const tell = tellStaff;

/** One notification per person for a publish: how many shifts are new, changed and taken off, and the days it is about. */
export async function queueRosterPushes(
  scope: CompanyScope,
  eventId: string,
  payload: PublishedPayload,
  now = Date.now(),
): Promise<number> {
  const people = new Set<string>();
  for (const c of payload.changes) for (const t of [c.before, c.after]) if (t?.staffId) people.add(t.staffId);
  let queued = 0;
  for (const staffId of people) {
    let got = 0;
    let changed = 0;
    let lost = 0;
    const days = new Set<string>();
    for (const c of payload.changes) {
      const mine = c.after?.staffId === staffId;
      const had = c.before?.staffId === staffId;
      if (!mine && !had) continue;
      if (mine && had) changed++;
      else if (mine) got++;
      else lost++;
      if (mine) days.add(c.after!.day);
      if (had) days.add(c.before!.day);
    }
    if (got + changed + lost === 0) continue;
    const parts = [
      ...(got ? [many(got, "new shift", "new shifts")] : []),
      ...(changed ? [many(changed, "changed shift", "changed shifts")] : []),
      ...(lost ? [many(lost, "shift taken off", "shifts taken off")] : []),
    ];
    const sorted = [...days].sort();
    const first = sorted[0]!;
    const last = sorted[sorted.length - 1]!;
    const when = first === last ? pushDay(first) : `${pushDay(first)} to ${pushDay(last)}`;
    const ok = await tell(
      scope,
      staffId,
      "published",
      { title: "Your roster changed", body: `${parts.join(", ")}. ${when}.`, key: `published:${eventId}:${staffId}`, tag: "roster" },
      now,
    );
    if (ok) queued++;
  }
  return queued;
}

/** The answer to a request for days off, to the person who asked: yes or no and the days, never what the manager wrote. */
export async function queueTimeOffPush(
  scope: CompanyScope,
  input: { id: string; staffId: string; from: string; to: string; approved: boolean },
  now = Date.now(),
): Promise<boolean> {
  const days = input.from === input.to ? pushDay(input.from) : `${pushDay(input.from)} to ${pushDay(input.to)}`;
  return tell(
    scope,
    input.staffId,
    "timeoff",
    {
      title: input.approved ? "Days off approved" : "Days off not approved",
      body: `${days}.`,
      key: `timeoff:${input.id}:${input.approved ? "yes" : "no"}`,
      tag: `timeoff:${input.id}`.slice(0, 60),
    },
    now,
  );
}

export type SwapNews =
  /** A colleague offers their shift to this person by name. */
  | { what: "offered"; from: string }
  /** A colleague said yes to this person's offer; the planner still answers. */
  | { what: "taken"; by: string }
  /** The named colleague said no. */
  | { what: "declined"; by: string }
  /** The planner said no. (A yes is a publish, which tells everyone itself.) */
  | { what: "refused" };
/** News about a swap for one of the people in it. `day` is the day of the offered shift. */
export async function queueSwapPush(
  scope: CompanyScope,
  input: { id: string; staffId: string; day: string; news: SwapNews },
  now = Date.now(),
): Promise<boolean> {
  const day = pushDay(input.day);
  const n = input.news;
  const body =
    n.what === "offered"
      ? `${firstName(n.from)} offers you a shift on ${day}.`
      : n.what === "taken"
        ? `${firstName(n.by)} said yes to your shift of ${day}. Your manager still has to answer.`
        : n.what === "declined"
          ? `${firstName(n.by)} said no to your shift of ${day}.`
          : `Your manager did not approve the swap of ${day}. Nothing changed on the roster.`;
  return tell(
    scope,
    input.staffId,
    "swap",
    { title: "Shift swap", body, key: `swap:${input.id}:${n.what}:${input.staffId}`, tag: `swap:${input.id}`.slice(0, 60) },
    now,
  );
}

/** Someone who plans the roster and whom they plan for: the server reads the list from the memberships (`plannersOf`). */
export interface PushPlanner {
  userId: string;
  reach: Reach;
  /** Whether they may publish: only such a planner can answer a swap. */
  publishes: boolean;
}
export type PlannerNews =
  /** Someone asked for days off. */
  | { what: "timeoff"; id: string }
  /** Someone asked for an open shift. */
  | { what: "shift"; id: string }
  /** A colleague said yes to an offered shift: the swap waits for a planner's answer. */
  | { what: "swap"; id: string };
/**
 * Tells the planners that something waits for their answer (ADR 0033, phase 2): each planner in whose reach it is,
 * never the person who asked. Read from the row as it is now, so nothing is told about a request that was already
 * answered or taken back. Words: a first name and the days, never the note.
 */
export async function queuePlannerPushes(
  scope: CompanyScope,
  planners: readonly PushPlanner[],
  news: PlannerNews,
  now = Date.now(),
): Promise<number> {
  if (planners.length === 0) return 0;
  const nameOf = async (staffId: string) => {
    const row = await scope.selectFrom("staff").select(["display_name", "user_id"]).where("id", "=", staffId).executeTakeFirst();
    return { name: firstName(row?.display_name ?? ""), userId: row?.user_id ?? null };
  };
  const shiftOf = async (id: string) => {
    const row = await scope
      .selectFrom("shifts")
      .select(["id", "site_id", "position_id", "staff_id", "day", "told"])
      .where("id", "=", id)
      .executeTakeFirst();
    return row
      ? { siteId: row.site_id, positionId: row.position_id, staffId: row.staff_id, day: readTold(row.told)?.day ?? row.day }
      : null;
  };
  let message: { title: string; body: string };
  let inReach: (reach: Reach) => Promise<boolean>;
  const not = new Set<string>();
  if (news.what === "timeoff") {
    const row = await scope
      .selectFrom("time_off")
      .select(["staff_id", "from_day", "to_day", "status"])
      .where("id", "=", news.id)
      .executeTakeFirst();
    if (!row || row.status !== "asked") return 0;
    const who = await nameOf(row.staff_id);
    if (who.userId) not.add(who.userId);
    const days = row.from_day === row.to_day ? pushDay(row.from_day) : `${pushDay(row.from_day)} to ${pushDay(row.to_day)}`;
    message = { title: "Days off asked", body: `${who.name} asks for days off. ${days}.` };
    inReach = (reach) => personInReach(scope, reach, row.staff_id);
  } else if (news.what === "shift") {
    const row = await scope
      .selectFrom("shift_requests")
      .select(["shift_id", "staff_id", "status"])
      .where("id", "=", news.id)
      .executeTakeFirst();
    const shift = row ? await shiftOf(row.shift_id) : null;
    if (!row || !shift || row.status !== "asked") return 0;
    const who = await nameOf(row.staff_id);
    if (who.userId) not.add(who.userId);
    message = { title: "Open shift asked", body: `${who.name} asks for the open shift of ${pushDay(shift.day)}.` };
    inReach = async (reach) => (await mayPlan(scope, reach, shift)) && (await personInReach(scope, reach, row.staff_id));
  } else {
    const row = await scope
      .selectFrom("shift_swaps")
      .select(["shift_id", "swap_shift_id", "from_staff_id", "taker_staff_id", "status"])
      .where("id", "=", news.id)
      .executeTakeFirst();
    const shift = row ? await shiftOf(row.shift_id) : null;
    if (!row || !shift || row.status !== "taken" || !row.taker_staff_id) return 0;
    const other = row.swap_shift_id ? await shiftOf(row.swap_shift_id) : null;
    const from = await nameOf(row.from_staff_id);
    const taker = await nameOf(row.taker_staff_id);
    for (const p of [from, taker]) if (p.userId) not.add(p.userId);
    message = {
      title: "Shift swap to answer",
      body: `${taker.name} takes the shift of ${from.name} on ${pushDay(shift.day)}. It waits for your answer.`,
    };
    const takerId = row.taker_staff_id;
    inReach = async (reach) =>
      (await mayPlan(scope, reach, shift)) &&
      (!other || (await mayPlan(scope, reach, other))) &&
      (await personInReach(scope, reach, takerId));
  }
  let queued = 0;
  for (const planner of planners) {
    if (not.has(planner.userId) || (news.what === "swap" && !planner.publishes) || !(await inReach(planner.reach))) continue;
    const ok = await queuePush(
      scope,
      {
        userId: planner.userId,
        kind: "asks",
        url: ASKS,
        ...message,
        key: `asks:${news.what}:${news.id}:${planner.userId}`,
        tag: `asks:${news.id}`.slice(0, 60),
      },
      now,
    );
    if (ok) queued++;
  }
  return queued;
}

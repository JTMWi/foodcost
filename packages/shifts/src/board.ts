import { InputError, type CompanyScope } from "@foodcost/db";
import { clockEvents, sessionsOf, sessionMinutes, STALE_HOURS, type ClockEvent } from "./clock.ts";
import { absMinute, localOf } from "./local.ts";
import { toldShifts } from "./publish.ts";
import { addDays, dayOf } from "./time.ts";

/*
 * The day's board for planners (ADR 0024): who is in, on a break, done, late or has not come, from what staff
 * were told and what was clocked. Nothing here changes anything.
 */
const LATE_KEY = "attendance.lateMinutes";
export const LATE_DEFAULT = 5;
export const LATE_MAX = 120;

/** From how many minutes a clock-in is early or late, and a person not yet in is "late" (company setting). */
export async function lateMinutes(scope: CompanyScope): Promise<number> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", LATE_KEY).executeTakeFirst();
  const n = row ? Number(row.value) : NaN;
  return Number.isInteger(n) && n >= 0 && n <= LATE_MAX ? n : LATE_DEFAULT;
}
export async function setLateMinutes(scope: CompanyScope, raw: unknown, now = Date.now()): Promise<number> {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > LATE_MAX)
    throw new InputError(`Give a whole number of minutes from 0 to ${LATE_MAX}.`, "lateMinutes", {
      key: "Give a whole number of minutes from 0 to {{LATE_MAX}}.",
      values: { LATE_MAX },
    });
  await scope
    .insertInto("company_settings", { key: LATE_KEY, value: String(n), updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value: String(n), updated_at: now }))
    .execute();
  return n;
}

export type BoardStatus = "in" | "break" | "done" | "waiting" | "late" | "missed" | "absent";
export interface BoardRow {
  staffId: string;
  name: string;
  siteId: string | null;
  shift: { id: string; positionId: string | null; startMin: number; endMin: number } | null;
  status: BoardStatus;
  /** When they clocked in, or went on a break. */
  since: number | null;
  workedMin: number;
  /** Clocked in long after the shift ended (or for most of a day with no shift): a manager looks at it. */
  stillIn: boolean;
  /** The day the open session began on, when it is an earlier day than the board's. */
  fromDay: string | null;
  /** Worked without a shift on the roster. */
  noShift: boolean;
  absence: string | null;
  /** The day's clock events for this person, for corrections. */
  events: { id: string; type: string; at: number; corrected: boolean; source: string; outside: boolean }[];
}

export async function dayBoard(
  scope: CompanyScope,
  opts: { day: unknown; siteId?: string | null; now?: number },
): Promise<{ day: string; rows: BoardRow[] }> {
  const now = opts.now ?? Date.now();
  const day = dayOf(opts.day, "day");
  const late = await lateMinutes(scope);
  const zones = new Map((await scope.selectFrom("sites").select(["id", "time_zone"]).execute()).map((s) => [s.id, s.time_zone] as const));
  const zone = (id: string | null) => (id ? zones.get(id) : null) ?? [...zones.values()][0] ?? "UTC";
  const shifts = (await toldShifts(scope, { from: day, to: day, siteId: opts.siteId })).filter((t) => t.staffId);
  // Nothing after "now" has happened yet: a board looked at for an earlier moment shows that moment.
  const events = (await clockEvents(scope, { from: addDays(day, -7), to: addDays(day, 1) })).filter((e) => e.at <= now);
  const byStaff = new Map<string, ClockEvent[]>();
  for (const e of events) byStaff.set(e.staffId, [...(byStaff.get(e.staffId) ?? []), e]);
  const absences = await scope.selectFrom("shift_absences").select(["staff_id", "kind"]).where("day", "=", day).execute();
  const absent = new Map(absences.map((a) => [a.staff_id, a.kind as string]));

  const ids = new Set<string>(shifts.map((t) => t.staffId!));
  const sessions = sessionsOf(events).filter((s) => !opts.siteId || s.siteId === opts.siteId);
  for (const s of sessions) if (s.day === day || (s.outAt === null && s.day < day)) ids.add(s.staffId);
  if (ids.size === 0) return { day, rows: [] };
  const names = new Map(
    (
      await scope
        .selectFrom("staff")
        .select(["id", "display_name"])
        .where("id", "in", [...ids])
        .execute()
    ).map((p) => [p.id, p.display_name]),
  );

  const rows: BoardRow[] = [];
  for (const staffId of ids) {
    const mine = shifts.filter((t) => t.staffId === staffId).sort((a, b) => a.startMin - b.startMin);
    const mineSessions = sessions.filter((s) => s.staffId === staffId);
    const today = mineSessions.filter((s) => s.day === day);
    const open = mineSessions.filter((s) => s.outAt === null && !s.abandoned && s.day <= day).at(-1);
    const first = mine[0] ?? null;
    const siteId = open?.siteId ?? today[0]?.siteId ?? first?.siteId ?? null;
    const l = localOf(now, zone(siteId));
    const nowAbs = absMinute(day, l.day, l.minute);
    const lastEnd = mine.at(-1)?.endMin ?? null;
    const stale = open ? now - open.inAt > STALE_HOURS * 3_600_000 : false;
    let status: BoardStatus;
    let since: number | null = null;
    let stillIn = false;
    if (open) {
      const b = open.breaks.at(-1);
      const onBreak = b !== undefined && b.to === null;
      status = onBreak ? "break" : "in";
      since = onBreak ? b.from : open.inAt;
      stillIn = stale || (lastEnd !== null ? nowAbs > lastEnd + STILL_IN_AFTER_MIN : mine.length === 0 && now - open.inAt > 14 * 3_600_000);
    } else if (today.length) status = "done";
    else if (absent.has(staffId)) status = "absent";
    else if (first && nowAbs >= (lastEnd ?? first.endMin)) status = "missed";
    else if (first && nowAbs >= first.startMin + late) status = "late";
    else status = "waiting";
    rows.push({
      staffId,
      name: names.get(staffId) ?? "",
      siteId,
      shift: first
        ? { id: (first as { id: string }).id, positionId: first.positionId, startMin: first.startMin, endMin: first.endMin }
        : null,
      status,
      since,
      workedMin: [...today, ...(open && !today.includes(open) ? [open] : [])].reduce((n, s) => n + sessionMinutes(s, now), 0),
      stillIn,
      fromDay: open && open.day < day ? open.day : null,
      noShift: mine.length === 0 && (today.length > 0 || open !== undefined),
      absence: absent.get(staffId) ?? null,
      events: (byStaff.get(staffId) ?? [])
        .filter((e) => e.day === day)
        .map((e) => ({ id: e.id, type: e.type, at: e.at, corrected: e.corrected, source: e.source, outside: e.outside === true })),
    });
  }
  rows.sort(
    (a, b) => (a.shift?.startMin ?? 1e6) - (b.shift?.startMin ?? 1e6) || a.name.localeCompare(b.name) || a.staffId.localeCompare(b.staffId),
  );
  return { day, rows };
}
const STILL_IN_AFTER_MIN = 60;

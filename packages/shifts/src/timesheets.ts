import { InputError, type CompanyScope } from "@foodcost/db";
import { clockEvents, minutesOf, sessionsOf, sessionMinutes, type Session } from "./clock.ts";
import { toldShifts } from "./publish.ts";
import { addDays, dayOf, mondayOf } from "./time.ts";

/*
 * Timesheets (ADR 0024): one person's week, Monday to Sunday. Planned is what staff were told, worked is what
 * the clock says (with a manager's corrections). A manager approves the week; an approved week keeps a copy of
 * its lines and refuses corrections until an owner or admin reopens it. Nothing here is a payroll figure.
 */
export interface SessionLine {
  siteId: string | null;
  inAt: number;
  outAt: number | null;
  breakMin: number;
  workedMin: number;
  corrected: boolean;
}
export type DayFlag = "no_clock" | "no_shift" | "open";
export interface DayLine {
  day: string;
  plannedMin: number;
  workedMin: number;
  shifts: { id: string; siteId: string; startMin: number; endMin: number; breakMin: number }[];
  sessions: SessionLine[];
  absence: string | null;
  flags: DayFlag[];
}
export interface Timesheet {
  staffId: string;
  name: string;
  weekStart: string;
  weekEnd: string;
  status: "open" | "approved";
  remark: string | null;
  approvedBy: string | null;
  approvedAt: number | null;
  lines: DayLine[];
  plannedMin: number;
  workedMin: number;
  /** Why it can't be approved yet, or null when it can. */
  notReady: string | null;
}

export const weekStartOf = (raw: unknown): string => mondayOf(dayOf(raw, "week"));

interface Week {
  start: string;
  end: string;
  now: number;
  today: string;
  told: Awaited<ReturnType<typeof toldShifts>>;
  sessions: Session[];
  absences: { staff_id: string; day: string; kind: string }[];
  sheets: Map<
    string,
    { status: "open" | "approved"; remark: string | null; approved_by: string | null; approved_at: number | null; lines: string | null }
  >;
  names: Map<string, string>;
}
async function loadWeek(scope: CompanyScope, start: string, today: string, now: number, staffId?: string | null): Promise<Week> {
  const end = addDays(start, 6);
  const told = (await toldShifts(scope, { from: start, to: end, staffId })).filter((t) => t.staffId);
  const sessions = sessionsOf(await clockEvents(scope, { from: addDays(start, -1), to: addDays(end, 1), staffId })).filter(
    (s) => s.day >= start && s.day <= end,
  );
  let aq = scope.selectFrom("shift_absences").select(["staff_id", "day", "kind"]).where("day", ">=", start).where("day", "<=", end);
  if (staffId) aq = aq.where("staff_id", "=", staffId);
  let tq = scope
    .selectFrom("timesheets")
    .select(["staff_id", "status", "remark", "approved_by", "approved_at", "lines"])
    .where("week_start", "=", start);
  if (staffId) tq = tq.where("staff_id", "=", staffId);
  const sheets = new Map(
    (await tq.execute()).map((r) => [
      r.staff_id,
      {
        status: r.status,
        remark: r.remark,
        approved_by: r.approved_by,
        approved_at: r.approved_at == null ? null : Number(r.approved_at),
        lines: r.lines,
      },
    ]),
  );
  const people = new Set<string>([...told.map((t) => t.staffId!), ...sessions.map((s) => s.staffId), ...sheets.keys()]);
  const names = new Map<string, string>();
  if (people.size)
    for (const p of await scope
      .selectFrom("staff")
      .select(["id", "display_name"])
      .where("id", "in", [...people])
      .execute())
      names.set(p.id, p.display_name);
  return { start, end, now, today, told, sessions, absences: await aq.execute(), sheets, names };
}

function linesOf(w: Week, staffId: string): DayLine[] {
  const lines: DayLine[] = [];
  for (let i = 0; i < 7; i++) {
    const day = addDays(w.start, i);
    const shifts = w.told
      .filter((t) => t.staffId === staffId && t.day === day)
      .map((t) => ({ id: (t as { id: string }).id, siteId: t.siteId, startMin: t.startMin, endMin: t.endMin, breakMin: t.breakMin }));
    const sessions = w.sessions
      .filter((s) => s.staffId === staffId && s.day === day)
      .map((s) => ({
        siteId: s.siteId,
        inAt: s.inAt,
        outAt: s.outAt,
        breakMin: minutesOf(s.breaks.reduce((n, b) => n + ((b.to ?? s.outAt ?? w.now) - b.from), 0)),
        workedMin: sessionMinutes(s, w.now),
        corrected: s.corrected,
      }));
    const absence = w.absences.find((a) => a.staff_id === staffId && a.day === day)?.kind ?? null;
    const plannedMin = shifts.reduce((n, s) => n + (s.endMin - s.startMin - s.breakMin), 0);
    const flags: DayFlag[] = [];
    if (plannedMin > 0 && sessions.length === 0 && !absence && day <= w.today) flags.push("no_clock");
    if (sessions.length > 0 && shifts.length === 0) flags.push("no_shift");
    if (sessions.some((s) => s.outAt === null)) flags.push("open");
    lines.push({ day, plannedMin, workedMin: sessions.reduce((n, s) => n + s.workedMin, 0), shifts, sessions, absence, flags });
  }
  return lines;
}

function sheetOf(w: Week, staffId: string): Timesheet {
  const row = w.sheets.get(staffId);
  const stored = row?.status === "approved" && row.lines ? (JSON.parse(row.lines) as DayLine[]) : null;
  const lines = stored ?? linesOf(w, staffId);
  const open = lines.some((l) => l.flags.includes("open"));
  return {
    staffId,
    name: w.names.get(staffId) ?? "",
    weekStart: w.start,
    weekEnd: w.end,
    status: row?.status ?? "open",
    remark: row?.remark ?? null,
    approvedBy: row?.approved_by ?? null,
    approvedAt: row?.approved_at ?? null,
    lines,
    plannedMin: lines.reduce((n, l) => n + l.plannedMin, 0),
    workedMin: lines.reduce((n, l) => n + l.workedMin, 0),
    notReady:
      row?.status === "approved"
        ? null
        : w.end >= w.today
          ? "The week isn't over yet."
          : open
            ? "Someone is still clocked in. Correct the missing clock-out first."
            : null,
  };
}

const todayFrom = (now: number) => new Date(now).toISOString().slice(0, 10);

export async function timesheetOf(
  scope: CompanyScope,
  staffId: string,
  week: unknown,
  opts: { today?: string; now?: number } = {},
): Promise<Timesheet> {
  const now = opts.now ?? Date.now();
  const person = await scope.selectFrom("staff").select("id").where("id", "=", staffId).executeTakeFirst();
  if (!person) throw new InputError("That person isn't in the staff list.", "staffId");
  const w = await loadWeek(scope, weekStartOf(week), opts.today ?? todayFrom(now), now, staffId);
  return sheetOf(w, staffId);
}

/** Everyone with shifts, clock times or a timesheet in the week. */
export async function timesheetsOfWeek(
  scope: CompanyScope,
  week: unknown,
  opts: { today?: string; now?: number } = {},
): Promise<Timesheet[]> {
  const now = opts.now ?? Date.now();
  const w = await loadWeek(scope, weekStartOf(week), opts.today ?? todayFrom(now), now);
  const people = new Set<string>([...w.told.map((t) => t.staffId!), ...w.sessions.map((s) => s.staffId), ...w.sheets.keys()]);
  return [...people].map((id) => sheetOf(w, id)).sort((a, b) => a.name.localeCompare(b.name) || a.staffId.localeCompare(b.staffId));
}

/** The person's own remark on their week; not once it is approved. */
export async function setRemark(scope: CompanyScope, staffId: string, week: unknown, remark: unknown, now = Date.now()): Promise<void> {
  const start = weekStartOf(week);
  const text = String(remark ?? "").trim() || null;
  if (text && text.length > 500) throw new InputError("Keep the remark under 500 characters.", "remark");
  const row = await scope
    .selectFrom("timesheets")
    .select(["id", "status"])
    .where("staff_id", "=", staffId)
    .where("week_start", "=", start)
    .executeTakeFirst();
  if (row?.status === "approved") throw new InputError("That week is approved, so the remark can't change.", "remark");
  if (row) await scope.updateTable("timesheets").set({ remark: text }).where("id", "=", row.id).execute();
  else
    await scope
      .insertInto("timesheets", {
        id: crypto.randomUUID(),
        staff_id: staffId,
        week_start: start,
        remark: text,
        status: "open",
        approved_by: null,
        approved_at: null,
        lines: null,
        created_at: now,
      })
      .execute();
}

/** A manager approves a finished week. `own`: the approver is the person themselves, which only owners and admins may do. */
export async function approveWeek(
  scope: CompanyScope,
  input: { staffId: string; week: unknown; userId: string | null; own: boolean; mayApproveOwn: boolean },
  opts: { today?: string; now?: number } = {},
): Promise<Timesheet> {
  const now = opts.now ?? Date.now();
  if (input.own && !input.mayApproveOwn)
    throw new InputError("You can't approve your own hours. Ask another manager, an owner or an admin.", "staffId");
  await scope.lock(`timesheet:${input.staffId}`);
  const sheet = await timesheetOf(scope, input.staffId, input.week, opts);
  if (sheet.status === "approved") throw new InputError("That week is already approved.", "week");
  if (sheet.notReady) throw new InputError(sheet.notReady, "week");
  const lines = JSON.stringify(sheet.lines);
  const row = await scope
    .selectFrom("timesheets")
    .select("id")
    .where("staff_id", "=", input.staffId)
    .where("week_start", "=", sheet.weekStart)
    .executeTakeFirst();
  const set = { status: "approved" as const, approved_by: input.userId, approved_at: now, lines };
  if (row) await scope.updateTable("timesheets").set(set).where("id", "=", row.id).execute();
  else
    await scope
      .insertInto("timesheets", {
        id: crypto.randomUUID(),
        staff_id: input.staffId,
        week_start: sheet.weekStart,
        remark: null,
        created_at: now,
        ...set,
      })
      .execute();
  return timesheetOf(scope, input.staffId, input.week, { ...opts, now });
}

/** An owner or admin opens an approved week again; the copy of its lines is dropped and it is worked out afresh. */
export async function reopenWeek(
  scope: CompanyScope,
  staffId: string,
  week: unknown,
  opts: { today?: string; now?: number } = {},
): Promise<Timesheet> {
  const start = weekStartOf(week);
  const row = await scope
    .selectFrom("timesheets")
    .select(["id", "status"])
    .where("staff_id", "=", staffId)
    .where("week_start", "=", start)
    .executeTakeFirst();
  if (!row || row.status !== "approved") throw new InputError("That week isn't approved.", "week");
  await scope
    .updateTable("timesheets")
    .set({ status: "open", approved_by: null, approved_at: null, lines: null })
    .where("id", "=", row.id)
    .execute();
  return timesheetOf(scope, staffId, start, opts);
}

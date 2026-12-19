import type { CompanyScope } from "@foodcost/db";
import { lateMinutes } from "./board.ts";
import { clockEvents, sessionsOf } from "./clock.ts";
import { absMinute, localOf } from "./local.ts";
import { toldShifts } from "./publish.ts";
import { addDays, dayOf } from "./time.ts";

/*
 * Attendance figures (ADR 0024): per person over a period, how many shifts were cancelled by the person, not
 * come to, missed sick or other, and how often the clock-in or clock-out was early or late. Counts only: no
 * ranking, no score. A sick day is a date and a kind, nothing more.
 */
export interface Attendance {
  staffId: string;
  name: string;
  /** Told shifts in the period that are over. */
  shifts: number;
  cancelled: number;
  noShow: number;
  sick: number;
  other: number;
  earlyIn: number;
  lateIn: number;
  earlyOut: number;
  lateOut: number;
}

export async function attendanceFigures(
  scope: CompanyScope,
  opts: { from: unknown; to: unknown; staffId?: string | null; staffIds?: readonly string[] | null; today?: string; now?: number },
): Promise<{ from: string; to: string; lateMinutes: number; people: Attendance[] }> {
  const from = dayOf(opts.from, "from");
  const to = dayOf(opts.to, "to");
  const now = opts.now ?? Date.now();
  const today = opts.today ?? new Date(now).toISOString().slice(0, 10);
  const late = await lateMinutes(scope);
  const zones = new Map((await scope.selectFrom("sites").select(["id", "time_zone"]).execute()).map((s) => [s.id, s.time_zone] as const));
  const told = (await toldShifts(scope, { from, to: to < today ? to : today, staffId: opts.staffId })).filter((t) => t.staffId);
  const sessions = sessionsOf(await clockEvents(scope, { from: addDays(from, -1), to: addDays(to, 1), staffId: opts.staffId }));
  let aq = scope.selectFrom("shift_absences").select(["staff_id", "day", "kind"]).where("day", ">=", from).where("day", "<=", to);
  if (opts.staffId) aq = aq.where("staff_id", "=", opts.staffId);
  const absences = await aq.execute();

  const people = new Map<string, Attendance>();
  const row = (id: string): Attendance => {
    let r = people.get(id);
    if (!r)
      people.set(
        id,
        (r = {
          staffId: id,
          name: "",
          shifts: 0,
          cancelled: 0,
          noShow: 0,
          sick: 0,
          other: 0,
          earlyIn: 0,
          lateIn: 0,
          earlyOut: 0,
          lateOut: 0,
        }),
      );
    return r;
  };
  for (const a of absences) {
    const r = row(a.staff_id);
    if (a.kind === "cancelled") r.cancelled++;
    else if (a.kind === "no_show") r.noShow++;
    else if (a.kind === "sick") r.sick++;
    else r.other++;
  }
  const used = new Set<string>();
  for (const t of told) {
    const id = t.staffId!;
    const r = row(id);
    const shiftId = (t as { id: string }).id;
    const zone = zones.get(t.siteId) ?? "UTC";
    const ended = t.day < today || (t.day === today && absMinute(t.day, localOf(now, zone).day, localOf(now, zone).minute) >= t.endMin);
    if (!ended) continue;
    r.shifts++;
    const s = sessions.find(
      (x) => x.staffId === id && !used.has(`${x.inEventId}`) && (x.shiftId === shiftId || (x.shiftId === null && x.day === t.day)),
    );
    if (!s) continue;
    used.add(s.inEventId);
    const inL = localOf(s.inAt, zone);
    const inMin = absMinute(t.day, inL.day, inL.minute);
    if (inMin <= t.startMin - late) r.earlyIn++;
    else if (inMin >= t.startMin + late) r.lateIn++;
    if (s.outAt !== null && !t.hideEnd) {
      const o = localOf(s.outAt, zone);
      const outMin = absMinute(t.day, o.day, o.minute);
      if (outMin <= t.endMin - late) r.earlyOut++;
      else if (outMin >= t.endMin + late) r.lateOut++;
    }
  }
  const ids = [...people.keys()];
  const names = ids.length
    ? new Map(
        (await scope.selectFrom("staff").select(["id", "display_name"]).where("id", "in", ids).execute()).map((p) => [
          p.id,
          p.display_name,
        ]),
      )
    : new Map<string, string>();
  for (const [id, r] of people) r.name = names.get(id) ?? "";
  return {
    from,
    to,
    lateMinutes: late,
    people: [...people.values()]
      .filter((p) => !opts.staffIds || opts.staffIds.includes(p.staffId))
      .sort((a, b) => a.name.localeCompare(b.name) || a.staffId.localeCompare(b.staffId)),
  };
}

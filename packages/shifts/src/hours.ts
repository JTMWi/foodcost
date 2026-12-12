import type { CompanyScope } from "@foodcost/db";
import { shiftRows } from "./shifts.ts";
import { addDays, mondayOf } from "./time.ts";

/*
 * Planned hours per person in a week, against the hours a week their contract says. A week is Monday to
 * Sunday; a shift counts for the week of the day it starts on, without its break. Every site counts: a person's
 * week is one week.
 */
export interface WeekHours {
  staffId: string;
  /** Planned minutes of work this week on the working roster. */
  minutes: number;
  shifts: number;
  /** Minutes a week on the contract that runs in this week; null without one, or when it names no hours. */
  contractMinutes: number | null;
  /** Planned minus contract; null without contract hours. */
  overMinutes: number | null;
}

export async function weekHours(
  scope: CompanyScope,
  day: string,
  // Hours a week on the contract are for whoever plans the roster; someone who only reads it gets the planned hours.
  opts: { withContract: boolean } = { withContract: true },
): Promise<{ from: string; to: string; people: WeekHours[] }> {
  const from = mondayOf(day);
  const to = addDays(from, 6);
  const planned = new Map<string, { minutes: number; shifts: number }>();
  for (const r of await shiftRows(scope, { from, to })) {
    if (r.removed || !r.staff_id) continue;
    const p = planned.get(r.staff_id) ?? { minutes: 0, shifts: 0 };
    p.minutes += r.end_min - r.start_min - r.break_min;
    p.shifts++;
    planned.set(r.staff_id, p);
  }
  if (planned.size === 0) return { from, to, people: [] };
  const contracts = opts.withContract
    ? await scope
        .selectFrom("employment_contracts")
        .select(["staff_id", "starts_on", "ends_on", "weekly_minutes"])
        .where("staff_id", "in", [...planned.keys()])
        .execute()
    : [];
  const people = [...planned.entries()].map(([staffId, p]) => {
    // The contract that runs on the last day of the week it touches; the latest one when two touch it.
    const running = contracts
      .filter((c) => c.staff_id === staffId && c.starts_on <= to && (c.ends_on == null || c.ends_on >= from))
      .sort((a, b) => b.starts_on.localeCompare(a.starts_on))[0];
    const contractMinutes = running?.weekly_minutes ?? null;
    return { staffId, ...p, contractMinutes, overMinutes: contractMinutes == null ? null : p.minutes - contractMinutes };
  });
  return { from, to, people: people.sort((a, b) => a.staffId.localeCompare(b.staffId)) };
}

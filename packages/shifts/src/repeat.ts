import { InputError } from "@foodcost/db";
import { addDays, dayOf } from "./time.ts";

/*
 * Repeating shifts: every day, every 1 to 4 weeks, or every month, from a first day until a last day or for
 * a number of times. One of the two ends is required, so a roster never fills up without end.
 */
export const REPEATS = ["day", "week", "month"] as const;
export type Every = (typeof REPEATS)[number];
export interface Repeat {
  every: Every;
  interval: number;
  startsOn: string;
  endsOn: string | null;
  count: number | null;
}
/** The most shifts one repeating shift makes: a year of days. */
export const MAX_OCCURRENCES = 366;

export interface RepeatInput {
  every?: unknown;
  interval?: unknown;
  until?: unknown;
  count?: unknown;
  /** Weeks only: the weekdays it falls on (0 Monday … 6 Sunday); none means the shift's own weekday. */
  weekdays?: unknown;
}
/** The weekdays asked for, sorted and without repeats. */
export function weekdaysOf(raw: unknown): number[] {
  if (raw == null) return [];
  if (!Array.isArray(raw) || raw.some((d) => typeof d !== "number" || !Number.isInteger(d) || d < 0 || d > 6))
    throw new InputError("Choose weekdays from Monday to Sunday.", "repeat.weekdays");
  return [...new Set(raw as number[])].sort((a, b) => a - b);
}
/** What was asked, checked. `startsOn` is the shift's own day. */
export function repeatOf(input: RepeatInput, startsOn: string): Repeat {
  if (!(REPEATS as readonly unknown[]).includes(input.every))
    throw new InputError("Choose how it repeats: every day, week or month.", "repeat.every");
  const every = input.every as Every;
  const interval = input.interval == null || input.interval === "" ? 1 : input.interval;
  if (typeof interval !== "number" || !Number.isInteger(interval) || interval < 1 || interval > 4)
    throw new InputError("Repeat every 1, 2, 3 or 4.", "repeat.interval");
  if (every === "day" && interval !== 1)
    throw new InputError("Days can't be skipped: repeat every day, or by the week.", "repeat.interval");
  if (every === "month" && interval > 2) throw new InputError("A month repeat is every month or every 2 months.", "repeat.interval");
  const endsOn = input.until == null || input.until === "" ? null : dayOf(input.until, "repeat.until");
  if (endsOn && endsOn < startsOn) throw new InputError("The last day can't be before the first shift.", "repeat.until");
  let count: number | null = null;
  if (input.count != null && input.count !== "") {
    if (typeof input.count !== "number" || !Number.isInteger(input.count) || input.count < 2 || input.count > MAX_OCCURRENCES)
      throw new InputError(`Give the number of times as a whole number from 2 to ${MAX_OCCURRENCES}.`, "repeat.count", {
        key: "Give the number of times as a whole number from 2 to {{MAX_OCCURRENCES}}.",
        values: { MAX_OCCURRENCES },
      });
    count = input.count;
  }
  if (!endsOn && count == null) throw new InputError("Say until which day it repeats, or how many times.", "repeat.until");
  const repeat = { every, interval, startsOn, endsOn, count };
  if (occurrences(repeat, MAX_OCCURRENCES + 1).length > MAX_OCCURRENCES)
    throw new InputError(`That makes more than ${MAX_OCCURRENCES} shifts. Choose an earlier last day.`, "repeat.until", {
      key: "That makes more than {{MAX_OCCURRENCES}} shifts. Choose an earlier last day.",
      values: { MAX_OCCURRENCES },
    });
  return repeat;
}

/** Each day the shift falls on, the first included. A month without that day of the month (the 31st) is skipped. */
export function occurrences(r: Repeat, limit = MAX_OCCURRENCES): string[] {
  const days: string[] = [];
  const max = Math.min(r.count ?? limit, limit);
  const [y, m, d] = r.startsOn.split("-").map(Number) as [number, number, number];
  for (let i = 0; days.length < max; i++) {
    let day: string | null;
    if (r.every === "month") {
      const at = new Date(Date.UTC(y, m - 1 + i * r.interval, d));
      // Day 31 in a month of 30 lands in the next month: not that month's shift.
      day = at.getUTCDate() === d ? at.toISOString().slice(0, 10) : null;
      if (i > limit * 2) break;
    } else {
      day = addDays(r.startsOn, i * (r.every === "week" ? 7 * r.interval : 1));
    }
    if (day && r.endsOn && day > r.endsOn) break;
    if (!day) {
      // A skipped month still has to stop at the last day.
      if (r.endsOn && new Date(Date.UTC(y, m - 1 + i * r.interval, 1)).toISOString().slice(0, 10) > r.endsOn) break;
      continue;
    }
    days.push(day);
  }
  return days;
}

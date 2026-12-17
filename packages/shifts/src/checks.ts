import { holidaysOf } from "./holidays.ts";
import type { Rules } from "./rules.ts";
import { addDays, daysBetween, formatTime, mondayOf, weekdayOf } from "./time.ts";

/*
 * The checks of a roster (plan phase 3, ADR 0020). `runChecks` is a pure function: it gets the shifts of the
 * business around the days asked for, what is known about each person, and the rule values, and says what is
 * wrong with which shift. A block stops publishing until the shift is changed or an owner or admin lets it
 * through with a reason; a warning only shows. Two shifts at once and approved time off are not here: those
 * are refused when the shift is saved (`refuseBusy`).
 *
 * The roster checked is the working one, drafts included: the point is to know before publishing.
 */
export const CHECKS = {
  no_contract: "warn",
  student_contract: "block",
  student_enrolment: "warn",
  student_hours: "block",
  student_hours_near: "warn",
  flexi_framework: "block",
  flexi_ok: "block",
  minor_late: "block",
  minor_sundays: "warn",
  extra_third_day: "block",
  extra_days_person: "warn",
  extra_days_business: "warn",
  extra_short: "warn",
  rest_daily: "warn",
  rest_weekly: "warn",
  break_missing: "warn",
  short_shift: "warn",
  late_notice: "warn",
  overtime: "warn",
  dimona_unfiled: "warn",
} as const;
export type CheckId = keyof typeof CHECKS;
export type Level = "block" | "warn";

export type WorkerKind = "fixed" | "student" | "flexi" | "extra";
export interface CheckContract {
  kind: WorkerKind;
  startsOn: string;
  endsOn: string | null;
  weeklyMinutes: number | null;
  written: boolean;
  viaAgency: boolean;
  variableRoster: boolean;
}
export interface CheckDocument {
  kind: string;
  from: string;
  to: string | null;
}
export interface CheckPerson {
  id: string;
  name: string;
  birthDate: string | null;
  contracts: CheckContract[];
  documents: CheckDocument[];
  studentYears: { year: number; hoursElsewhere: number; ordinary: boolean }[];
}
export interface CheckShift {
  id: string;
  staffId: string | null;
  siteId: string;
  day: string;
  startMin: number;
  endMin: number;
  breakMin: number;
  /** Staff were told about this shift exactly as it is now. */
  toldAsIs: boolean;
  /** Check ids an owner or admin let this shift through. */
  overridden: string[];
  /** The Dimona declaration this shift needs is on record as filed. Left out: not looked at. */
  declared?: boolean;
}
export interface CheckWorld {
  rules: Rules;
  country: string;
  /** Every shift of the business in the years the days asked for touch, whatever the site. */
  shifts: CheckShift[];
  people: CheckPerson[];
  /** Findings are given for shifts on these days (and at this site, if one is named). */
  from: string;
  to: string;
  siteId?: string | null;
  today: string;
  /** A registered till at every site: raises the overtime ceiling in horeca. */
  registeredTill: boolean;
  /** Checks the business switched off: they say nothing, so they neither block nor warn. */
  off?: readonly string[];
}
export interface Finding {
  check: CheckId;
  /** "block" until someone let it through: then `overridden` is true and it no longer stops a publish. */
  level: Level;
  overridden: boolean;
  shiftId: string;
  staffId: string;
  day: string;
  /** A sentence for the planner: what is wrong and what to do. */
  message: string;
  /** The same sentence as a text with values, for a screen in another language (`serverText`): hours are numbers. */
  say: { key: string; values: Record<string, string | number> };
}

const covers = (from: string, to: string | null, day: string) => from <= day && (to === null || to >= day);
export const contractOn = <T extends { startsOn: string; endsOn: string | null }>(contracts: T[], day: string): T | null =>
  contracts.find((c) => covers(c.startsOn, c.endsOn, day)) ?? null;
/** Whole years between a birth date and a day. */
export function ageOn(birthDate: string, day: string): number {
  const years = Number(day.slice(0, 4)) - Number(birthDate.slice(0, 4));
  return day.slice(5) < birthDate.slice(5) ? years - 1 : years;
}
/** Minutes worked in a shift, the break taken off. */
export const workedMinutes = (s: { startMin: number; endMin: number; breakMin: number }) => Math.max(0, s.endMin - s.startMin - s.breakMin);
/** Hours a shift counts for a student: every started hour is a whole one. */
export const studentHours = (s: { startMin: number; endMin: number; breakMin: number }) => Math.ceil(workedMinutes(s) / 60);
export const quarterOf = (day: string): string => `${day.slice(0, 4)}-Q${Math.floor((Number(day.slice(5, 7)) - 1) / 3) + 1}`;
export function quarterDays(quarter: string): { from: string; to: string } {
  const year = Number(quarter.slice(0, 4));
  const q = Number(quarter.slice(6));
  const first = `${year}-${String((q - 1) * 3 + 1).padStart(2, "0")}-01`;
  const next = q === 4 ? `${year + 1}-01-01` : `${year}-${String(q * 3 + 1).padStart(2, "0")}-01`;
  return { from: first, to: addDays(next, -1) };
}
/** Days from `today` up to and not including `day` that are working days: every day but Sundays and public holidays. */
export function workingDaysUntil(country: string, today: string, day: string): number {
  if (day <= today) return 0;
  const holidays = new Set([Number(today.slice(0, 4)), Number(day.slice(0, 4))].flatMap((y) => holidaysOf(country, y).map((h) => h.day)));
  let n = 0;
  for (let d = today; d < day; d = addDays(d, 1)) if (weekdayOf(d) !== 6 && !holidays.has(d)) n++;
  return n;
}

const EPOCH = "2000-01-03"; // a Monday
const at = (day: string, min: number) => daysBetween(EPOCH, day) * 1440 + min;
const hours = (minutes: number) => {
  const h = Math.round((minutes / 60) * 10) / 10;
  return `${h} ${h === 1 ? "hour" : "hours"}`;
};

export function runChecks(w: CheckWorld): Finding[] {
  const out: Finding[] = [];
  const inFocus = (s: CheckShift) => s.day >= w.from && s.day <= w.to && (!w.siteId || s.siteId === w.siteId);
  const byPerson = new Map<string, CheckShift[]>();
  for (const s of w.shifts) {
    if (!s.staffId) continue;
    byPerson.set(s.staffId, [...(byPerson.get(s.staffId) ?? []), s]);
  }
  const people = new Map(w.people.map((p) => [p.id, p]));
  /** `key` is the sentence with `{{name}}` places; a value named `xH` is minutes, shown in English as "2 hours" and sent as hours. */
  const say = (check: CheckId, s: CheckShift, key: string, values: Record<string, string | number> = {}) => {
    if (!inFocus(s) || w.off?.includes(check)) return;
    const overridden = CHECKS[check] === "block" && s.overridden.includes(check);
    const message = key.replace(/\{\{(\w+?)(H?)\}\}( hours)?/g, (all, name: string, h: string) =>
      h ? hours(Number(values[name + h])) : String(values[name]),
    );
    const sent: Record<string, string | number> = {};
    for (const [name, v] of Object.entries(values)) sent[name] = name.endsWith("H") ? Math.round((Number(v) / 60) * 10) / 10 : v;
    out.push({
      check,
      level: CHECKS[check],
      overridden,
      shiftId: s.id,
      staffId: s.staffId!,
      day: s.day,
      message,
      say: { key, values: sent },
    });
  };

  // Extras' days of the whole business, per year: agency extras count too.
  const businessExtraDays = new Map<number, Set<string>>();
  const extraShifts: CheckShift[] = [];
  for (const s of w.shifts) {
    const p = s.staffId ? people.get(s.staffId) : null;
    if (!p || contractOn(p.contracts, s.day)?.kind !== "extra") continue;
    extraShifts.push(s);
  }
  extraShifts.sort((a, b) => at(a.day, a.startMin) - at(b.day, b.startMin));
  for (const s of extraShifts) {
    const year = Number(s.day.slice(0, 4));
    const days = businessExtraDays.get(year) ?? new Set<string>();
    days.add(`${s.staffId}|${s.day}`);
    businessExtraDays.set(year, days);
    const limit = w.rules("extra.daysPerBusiness", s.day);
    if (days.size >= (limit * w.rules("extra.warnPercent", s.day)) / 100)
      say(
        "extra_days_business",
        s,
        "This is day {{days}} of the {{limit}} days a year the business may use extras. Past {{limit}}, extras are declared as ordinary staff.",
        { days: days.size, limit },
      );
  }

  for (const [staffId, list] of byPerson) {
    const p = people.get(staffId);
    if (!p) continue;
    const shifts = [...list].sort((a, b) => at(a.day, a.startMin) - at(b.day, b.startMin));
    const studentSoFar = new Map<number, number>();
    const extraDays = new Map<number, Set<string>>();
    const overSoFar = new Map<number, number>();
    const weekMinutes = new Map<string, number>();
    const weekLast = new Map<string, CheckShift>();
    for (const s of shifts) {
      const week = mondayOf(s.day);
      weekMinutes.set(week, (weekMinutes.get(week) ?? 0) + workedMinutes(s));
      weekLast.set(week, s);
    }

    shifts.forEach((s, i) => {
      const contract = contractOn(p.contracts, s.day);
      const kind = contract?.kind ?? null;
      const year = Number(s.day.slice(0, 4));
      const age = p.birthDate ? ageOn(p.birthDate, s.day) : null;
      const minor = age !== null && age < 18;
      const has = (docKind: string, day = s.day) => p.documents.some((d) => d.kind === docKind && covers(d.from, d.to, day));

      if (!contract && p.contracts.length > 0)
        say(
          "no_contract",
          s,
          "{{name}} has no contract that covers {{day}}. Add one under People, or the checks can't tell what applies.",
          { name: p.name, day: s.day },
        );

      if (kind === "student") {
        if (!has("student_contract"))
          say("student_contract", s, "{{name}} has no signed student contract on record for {{day}}. Add it under People, Documents.", {
            name: p.name,
            day: s.day,
          });
        if (!has("enrolment"))
          say("student_enrolment", s, "{{name}} has no enrolment certificate on record for {{day}}.", { name: p.name, day: s.day });
        const mine = p.studentYears.find((y) => y.year === year);
        const used = (studentSoFar.get(year) ?? mine?.hoursElsewhere ?? 0) + studentHours(s);
        studentSoFar.set(year, used);
        const limit = w.rules("student.hoursPerYear", s.day);
        if (used > limit && !mine?.ordinary)
          say(
            "student_hours",
            s,
            "With this shift {{name}} is at {{used}} of {{limit}} student hours in {{year}}. Hours past {{limit}} cost ordinary contributions: plan someone else, or accept that for this student under People.",
            { name: p.name, used, limit, year },
          );
        else if (used >= (limit * w.rules("student.warnPercent", s.day)) / 100 && used <= limit)
          say("student_hours_near", s, "With this shift {{name}} is at {{used}} of {{limit}} student hours in {{year}}.", {
            name: p.name,
            used,
            limit,
            year,
          });
      }

      if (kind === "flexi") {
        if (!has("flexi_framework"))
          say(
            "flexi_framework",
            s,
            "{{name}} has no signed flexi-job framework agreement on record for {{day}}. Add it under People, Documents.",
            { name: p.name, day: s.day },
          );
        if (!has("flexi_ok"))
          say(
            "flexi_ok",
            s,
            "No OK from the RSZ is on record for {{name}}'s flexi-job in {{quarter}}. Declare the quarter and note the answer under People, Documents.",
            { name: p.name, quarter: quarterOf(s.day) },
          );
      }

      if (kind === "extra") {
        const days = extraDays.get(year) ?? new Set<string>();
        days.add(s.day);
        extraDays.set(year, days);
        const row = w.rules("extra.daysInRow", s.day);
        let run = 1;
        while (days.has(addDays(s.day, -run))) run++;
        if (run > row)
          say(
            "extra_third_day",
            s,
            "{{name}} would work as an extra on {{run}} days in a row. More than {{row}} makes the whole run ordinary employment: plan someone else or break the run.",
            { name: p.name, run, row },
          );
        const limit = w.rules("extra.daysPerPerson", s.day);
        if (days.size >= (limit * w.rules("extra.warnPercent", s.day)) / 100)
          say("extra_days_person", s, "This is day {{days}} of the {{limit}} days a year {{name}} may work as an extra.", {
            days: days.size,
            limit,
            name: p.name,
          });
        const least = w.rules("extra.minMinutes", s.day);
        if (s.endMin - s.startMin < least)
          say(
            "extra_short",
            s,
            "An extra's shift under {{leastH}} hours can't be declared with a start and an end time; it is declared with the start only and counts as 6 hours.",
            { leastH: least },
          );
      }

      if (age !== null && minor) {
        const end = w.rules(age < 16 ? "minor.under16EndMinute" : "minor.under18EndMinute", s.day);
        if (s.endMin > end)
          say("minor_late", s, "{{name}} is {{age}} on {{day}} and may not work after {{latest}}. This shift ends at {{shiftEnd}}.", {
            name: p.name,
            age,
            day: s.day,
            latest: formatTime(end),
            shiftEnd: formatTime(s.endMin),
          });
        if (weekdayOf(s.day) === 6 && shifts.some((o) => o.day === addDays(s.day, -7)))
          say(
            "minor_sundays",
            s,
            "{{name}} is under 18 and would work a second Sunday in a row. Someone under 18 works at most one Sunday in two.",
            { name: p.name },
          );
      }

      const prev = shifts[i - 1];
      if (prev && prev.day !== s.day) {
        const gap = at(s.day, s.startMin) - at(prev.day, prev.endMin);
        const need = w.rules(minor ? "rest.dailyMinutesMinor" : "rest.dailyMinutes", s.day);
        if (gap < need)
          say(
            "rest_daily",
            s,
            "{{name}} has {{gapH}} hours of rest before this shift, after the one that ends {{prevDay}} {{prevEnd}}. The least is {{needH}} hours.",
            {
              name: p.name,
              gapH: Math.max(0, gap),
              prevDay: prev.endMin >= 1440 ? addDays(prev.day, 1) : prev.day,
              prevEnd: formatTime(prev.endMin % 1440),
              needH: need,
            },
          );
      }

      const longest = w.rules(minor ? "break.afterMinutesMinor" : "break.afterMinutes", s.day);
      if (s.breakMin === 0 && s.endMin - s.startMin > longest)
        say("break_missing", s, "This shift is longer than {{longestH}} hours and has no break.", { longestH: longest });

      if (kind === "fixed" && contract!.weeklyMinutes !== null) {
        const partTime = contract!.weeklyMinutes < w.rules("partTime.fullWeekMinutes", s.day);
        const least = w.rules("partTime.minShiftMinutes", s.day);
        if (partTime && s.endMin - s.startMin < least)
          say("short_shift", s, "A part-time worker's shift is at least {{leastH}} hours. This one is {{lengthH}} hours.", {
            leastH: least,
            lengthH: s.endMin - s.startMin,
          });
        const notice = w.rules("notice.workingDays", s.day);
        if (partTime && contract!.variableRoster && !s.toldAsIs && s.day >= w.today && workingDaysUntil(w.country, w.today, s.day) < notice)
          say(
            "late_notice",
            s,
            "{{name}} has a changing part-time roster and must know a shift {{notice}} working days ahead. This one is told later than that: agree it with {{name}} first.",
            { name: p.name, notice },
          );
      }

      if (s.declared === false && s.day >= w.today && kind && kind !== "fixed" && !contract!.viaAgency)
        say(
          "dimona_unfiled",
          s,
          "No Dimona declaration is on record for this shift of {{name}}. File it before the shift starts and mark it under Dimona.",
          { name: p.name },
        );

      // Once a week, on the person's last shift of that week.
      const week = mondayOf(s.day);
      if (weekLast.get(week) === s) {
        const inWeek = shifts.filter((o) => mondayOf(o.day) === week);
        const start = at(week, 0);
        const end = start + 7 * 1440;
        const before = shifts.filter((o) => at(o.day, o.endMin) <= at(inWeek[0]!.day, inWeek[0]!.startMin) && o !== inWeek[0]).at(-1);
        const after = shifts.find((o) => at(o.day, o.startMin) >= at(s.day, s.endMin) && o !== s);
        // Free stretches that touch this week, each as long as it really is; with nothing before or after, long enough.
        const gaps: number[] = [];
        const first = inWeek[0]!;
        gaps.push(before ? at(first.day, first.startMin) - Math.max(at(before.day, before.endMin), start - 7 * 1440) : Infinity);
        for (let k = 1; k < inWeek.length; k++)
          gaps.push(at(inWeek[k]!.day, inWeek[k]!.startMin) - at(inWeek[k - 1]!.day, inWeek[k - 1]!.endMin));
        gaps.push(after ? Math.min(at(after.day, after.startMin), end + 7 * 1440) - at(s.day, s.endMin) : Infinity);
        const need = w.rules("rest.weeklyMinutes", s.day);
        const best = Math.max(...gaps);
        if (best < need)
          say(
            "rest_weekly",
            s,
            "{{name}} has no unbroken rest of {{needH}} hours around the week of {{week}}; the longest is {{bestH}} hours.",
            { name: p.name, needH: need, week, bestH: best },
          );

        if (kind === "fixed" && contract!.weeklyMinutes !== null) {
          const over = Math.max(0, (weekMinutes.get(week) ?? 0) - contract!.weeklyMinutes);
          const total = (overSoFar.get(year) ?? 0) + over;
          overSoFar.set(year, total);
          const limit = w.rules(w.registeredTill ? "overtime.hoursPerYearRegisteredTill" : "overtime.hoursPerYear", s.day) * 60;
          if (over > 0 && total >= (limit * w.rules("overtime.warnPercent", s.day)) / 100)
            say(
              "overtime",
              s,
              "{{name}} is planned {{totalH}} hours above contract hours in {{year}}; the ceiling for voluntary overtime is {{limitH}} hours.",
              { name: p.name, totalH: total, year, limitH: limit },
            );
        }
      }
    });
  }
  const order = (f: Finding) => `${f.day}|${f.shiftId}|${f.level}|${f.check}`;
  return out.sort((a, b) => order(a).localeCompare(order(b)));
}

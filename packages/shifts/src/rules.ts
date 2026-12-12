/*
 * The numbers the checks use (ADR 0020). A rule set is one list per country; each value says since when it
 * holds, where it comes from and when someone last read that source, so a change in the law is a new line with a
 * new date, never an edit of an old one. The country comes from the business (`companies.country`); a country
 * without a list gets no checks beyond the ones every roster has (two shifts at once, approved time off).
 */
export interface RuleValue {
  id: RuleId;
  value: number;
  /** ISO day from which this value holds. */
  from: string;
  /** What the number is, in a sentence. */
  what: string;
  source: string;
  /** ISO day the source was last read. */
  checked: string;
  /** What is not certain about it, if anything: shown to owners, so they can ask their social secretariat. */
  doubt?: string;
}
export const RULE_IDS = [
  "student.hoursPerYear",
  "student.warnPercent",
  "extra.daysPerPerson",
  "extra.daysPerBusiness",
  "extra.daysInRow",
  "extra.minMinutes",
  "extra.warnPercent",
  "rest.dailyMinutes",
  "rest.dailyMinutesMinor",
  "rest.weeklyMinutes",
  "break.afterMinutes",
  "break.afterMinutesMinor",
  "minor.under16EndMinute",
  "minor.under18EndMinute",
  "partTime.minShiftMinutes",
  "partTime.fullWeekMinutes",
  "notice.workingDays",
  "overtime.hoursPerYear",
  "overtime.hoursPerYearRegisteredTill",
  "overtime.warnPercent",
] as const;
export type RuleId = (typeof RULE_IDS)[number];

const CHECKED = "2026-12-12";
const BE: RuleValue[] = [
  {
    id: "student.hoursPerYear",
    value: 650,
    from: "2025-01-01",
    what: "Hours a student may work in a calendar year at reduced contributions, all employers together.",
    source: "RSZ pages read for the Dimona rules document",
    checked: "2026-12-11",
  },
  {
    id: "student.warnPercent",
    value: 80,
    from: "2025-01-01",
    what: "Share of the student hours from which the roster warns.",
    source: "plan, decision 4",
    checked: CHECKED,
  },
  {
    id: "extra.daysPerPerson",
    value: 50,
    from: "2023-01-01",
    what: "Days a year one person may work as an extra (occasional worker in horeca).",
    source: "RSZ pages read for the Dimona rules document",
    checked: "2026-12-11",
  },
  {
    id: "extra.daysPerBusiness",
    value: 200,
    from: "2023-01-01",
    what: "Days a year a business may use extras, all extras together.",
    source: "RSZ pages read for the Dimona rules document",
    checked: "2026-12-11",
  },
  {
    id: "extra.daysInRow",
    value: 2,
    from: "2023-01-01",
    what: "Days in a row someone may work as an extra for the same business; a third day makes the whole run ordinary employment.",
    source: "RSZ pages read for the Dimona rules document",
    checked: "2026-12-11",
  },
  {
    id: "extra.minMinutes",
    value: 120,
    from: "2023-01-01",
    what: "Shortest shift of an extra that can be declared with a start and an end time.",
    source: "RSZ pages read for the Dimona rules document",
    checked: "2026-12-11",
  },
  {
    id: "extra.warnPercent",
    value: 80,
    from: "2023-01-01",
    what: "Share of the extras' days from which the roster warns.",
    source: "plan",
    checked: CHECKED,
  },
  {
    id: "rest.dailyMinutes",
    value: 11 * 60,
    from: "2000-01-01",
    what: "Rest between two working days.",
    source: "https://www.hetacv.be/het-acv/sectoren/voeding-en-horeca/sectoren/302-00-horeca/horecakrant/de-arbeidsduur-in-de-horeca",
    checked: CHECKED,
    doubt: "A split shift on one day is not counted. Reception and night staff may have 8 hours on a change of shift.",
  },
  {
    id: "rest.dailyMinutesMinor",
    value: 12 * 60,
    from: "2000-01-01",
    what: "Rest between two working days for someone under 18. No exceptions.",
    source: "https://werk.belgie.be/nl/themas/arbeidsreglementering/jeugdige-werknemers",
    checked: CHECKED,
  },
  {
    id: "rest.weeklyMinutes",
    value: 35 * 60,
    from: "2000-01-01",
    what: "One unbroken rest in every week: 24 hours joined to the daily rest of 11.",
    source: "plan, law read on 2026-12-11",
    checked: "2026-12-11",
  },
  {
    id: "break.afterMinutes",
    value: 6 * 60,
    from: "2000-01-01",
    what: "Longest time worked without a break.",
    source: "plan, law read on 2026-12-11",
    checked: "2026-12-11",
  },
  {
    id: "break.afterMinutesMinor",
    value: 270,
    from: "2000-01-01",
    what: "Longest time someone under 18 works without a break (then half an hour).",
    source: "https://werk.belgie.be/nl/themas/arbeidsreglementering/jeugdige-werknemers",
    checked: CHECKED,
  },
  {
    id: "minor.under16EndMinute",
    value: 20 * 60,
    from: "2000-01-01",
    what: "Latest end of work for someone under 16.",
    source: "https://werk.belgie.be/nl/themas/arbeidsreglementering/jeugdige-werknemers",
    checked: CHECKED,
  },
  {
    id: "minor.under18EndMinute",
    value: 23 * 60,
    from: "2000-01-01",
    what: "Latest end of work for someone of 16 or 17 in horeca.",
    source: "https://werk.belgie.be/nl/themas/arbeidsreglementering/jeugdige-werknemers",
    checked: CHECKED,
    doubt:
      "The general limit is 20:00; horeca may go later under the royal decree of 11 April 1999, and never between midnight and 04:00. The official page names the decree without its hour: confirm 23:00 with your social secretariat.",
  },
  {
    id: "partTime.minShiftMinutes",
    value: 180,
    from: "2000-01-01",
    what: "Shortest work period of a part-time worker.",
    source: "https://werk.belgie.be/nl/themas/arbeidsreglementering/jeugdige-werknemers",
    checked: CHECKED,
    doubt: "Sector agreements can allow shorter periods; ask what holds for your joint committee.",
  },
  {
    id: "partTime.fullWeekMinutes",
    value: 38 * 60,
    from: "2003-01-01",
    what: "A full working week; fewer contract hours is part-time.",
    source: "labour act",
    checked: CHECKED,
  },
  {
    id: "notice.workingDays",
    value: 3,
    from: "2023-01-01",
    what: "Working days before a shift by which a part-time worker with a changing roster must be told, in horeca (joint committee 302).",
    source: "https://www.hetacv.be/het-acv/sectoren/voeding-en-horeca/sectoren/302-00-horeca/horecakrant/de-arbeidsduur-in-de-horeca",
    checked: CHECKED,
    doubt: "The law says 7 working days; a sector agreement may shorten it to no less than 3, which horeca did. Outside horeca it is 7.",
  },
  {
    id: "overtime.hoursPerYear",
    value: 360,
    from: "2026-04-01",
    what: "Voluntary overtime hours in a calendar year.",
    source: "https://www.securex.be/nl/lex4you/werkgever/themas/arbeidsduur/basisprincipes/wat-zijn-vrijwillige-overuren",
    checked: CHECKED,
    doubt:
      "The roster counts planned hours above contract hours, which is not the same as voluntary overtime: a first sign, not the count your social secretariat keeps.",
  },
  {
    id: "overtime.hoursPerYearRegisteredTill",
    value: 450,
    from: "2026-04-01",
    what: "Voluntary overtime hours in a calendar year for a horeca business that uses a registered till at every site.",
    source: "https://www.securex.be/nl/lex4you/werkgever/themas/arbeidsduur/basisprincipes/wat-zijn-vrijwillige-overuren",
    checked: CHECKED,
  },
  {
    id: "overtime.warnPercent",
    value: 80,
    from: "2026-04-01",
    what: "Share of the overtime hours from which the roster warns.",
    source: "plan",
    checked: CHECKED,
  },
];

const SETS: Record<string, RuleValue[]> = { BE };

/** Whether this country has a rule set. */
export const knowsRules = (country: string): boolean => country.toUpperCase() in SETS;
/** Every value of a country, for the screen that shows where the numbers come from. */
export const ruleValues = (country: string): RuleValue[] => SETS[country.toUpperCase()] ?? [];

export type Rules = (id: RuleId, day: string) => number;
/** The value of a rule on a day: the newest line that had started by then. Null for a country without rules. */
export function rulesOf(country: string): Rules | null {
  const set = SETS[country.toUpperCase()];
  if (!set) return null;
  return (id, day) => {
    const lines = set.filter((v) => v.id === id).sort((a, b) => b.from.localeCompare(a.from));
    const line = lines.find((v) => v.from <= day) ?? lines.at(-1);
    if (!line) throw new Error(`No value for rule ${id}.`);
    return line.value;
  };
}

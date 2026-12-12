import { addDays } from "./time.ts";

/*
 * Public holidays, marked on the roster. Belgium's ten legal holidays for now; a country we have no list for
 * has none marked, which is not the same as having none. Names are in English, like every server message.
 */
export interface Holiday {
  day: string;
  name: string;
}

/** Easter Sunday of a year in the Gregorian calendar (the "anonymous" computus). */
export function easter(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

const BE = (year: number): Holiday[] => {
  const e = easter(year);
  return [
    { day: `${year}-01-01`, name: "New Year's Day" },
    { day: addDays(e, 1), name: "Easter Monday" },
    { day: `${year}-05-01`, name: "Labour Day" },
    { day: addDays(e, 39), name: "Ascension Day" },
    { day: addDays(e, 50), name: "Whit Monday" },
    { day: `${year}-07-21`, name: "National Day" },
    { day: `${year}-08-15`, name: "Assumption" },
    { day: `${year}-11-01`, name: "All Saints' Day" },
    { day: `${year}-11-11`, name: "Armistice Day" },
    { day: `${year}-12-25`, name: "Christmas Day" },
  ];
};
const LISTS: Record<string, (year: number) => Holiday[]> = { BE };

/** Whether we have a list for a country (ISO 3166-1 alpha-2). */
export const knowsHolidays = (country: string): boolean => country.toUpperCase() in LISTS;
export function holidaysOf(country: string, year: number): Holiday[] {
  return (LISTS[country.toUpperCase()]?.(year) ?? []).sort((a, b) => a.day.localeCompare(b.day));
}
/** The holidays from one day to another, both included. */
export function holidaysBetween(country: string, from: string, to: string): Holiday[] {
  const out: Holiday[] = [];
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++)
    out.push(...holidaysOf(country, y).filter((h) => h.day >= from && h.day <= to));
  return out;
}

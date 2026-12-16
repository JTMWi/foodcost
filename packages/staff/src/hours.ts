import { InputError } from "@foodcost/db";

/**
 * Opening hours of a site, per weekday. People type a day as text ("11:30-14:30, 18:00-23:00"; empty when
 * closed); it is kept as JSON on the site and given back as the same text, tidied. A period that ends at or
 * before its start ends the next day ("18:00-02:00"), and only the last period of a day may do that.
 */
export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Day = (typeof DAYS)[number];
export interface Period {
  from: string;
  to: string;
}
export type OpeningHours = Partial<Record<Day, Period[]>>;
export type HoursText = Record<Day, string>;

const MAX_PERIODS = 3;
const EXAMPLE = "Write the hours like 11:30-14:30, 18:00-23:00, or leave the day empty when closed.";

/** "9", "9:30", "09.30", "9h30" or "24:00" as minutes after midnight; null when it is not a time. */
function minutes(text: string): number | null {
  const m = /^(\d{1,2})(?:[:.h](\d{2}))?h?$/i.exec(text.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  if (min > 59 || h > 24 || (h === 24 && min > 0)) return null;
  return (h * 60 + min) % 1440;
}
const clock = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

/** One day as typed. Throws an InputError that names the day's field. */
export function parseDay(text: unknown, field: string): Period[] {
  const raw = String(text ?? "").trim();
  if (!raw) return [];
  const parts = raw
    .split(/[,;]|\band\b/i)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length > MAX_PERIODS)
    throw new InputError(`Give at most ${MAX_PERIODS} periods for one day.`, field, {
      key: "Give at most {{MAX_PERIODS}} periods for one day.",
      values: { MAX_PERIODS },
    });
  const out: Period[] = [];
  let end = -1;
  for (const [i, part] of parts.entries()) {
    const sides = part.split(/\s*(?:-|–|—|\bto\b|\buntil\b)\s*/i);
    const from = sides.length === 2 ? minutes(sides[0]!) : null;
    const to = sides.length === 2 ? minutes(sides[1]!) : null;
    if (from === null || to === null)
      throw new InputError(`"${part}" isn't a period. ${EXAMPLE}`, field, {
        key: '"{{part}}" isn\'t a period. {{EXAMPLE}}',
        values: { part, EXAMPLE },
      });
    if (from < end)
      throw new InputError(`"${part}" starts before the period in front of it ends. Put the periods in order.`, field, {
        key: '"{{part}}" starts before the period in front of it ends. Put the periods in order.',
        values: { part },
      });
    if (to <= from && i < parts.length - 1)
      throw new InputError(`"${part}" runs past midnight, so it has to be the last period of the day.`, field, {
        key: '"{{part}}" runs past midnight, so it has to be the last period of the day.',
        values: { part },
      });
    out.push({ from: clock(from), to: clock(to) });
    end = to <= from ? 1440 : to;
  }
  return out;
}

export const formatDay = (periods: Period[] | undefined): string => (periods ?? []).map((p) => `${p.from}-${p.to}`).join(", ");

/** The week as typed, one text per day; days not named keep `before`. */
export function parseHours(input: unknown, before: OpeningHours = {}): OpeningHours {
  if (input == null) return before;
  if (typeof input !== "object" || Array.isArray(input)) throw new InputError(EXAMPLE, "hours");
  const out: OpeningHours = { ...before };
  for (const [day, text] of Object.entries(input as Record<string, unknown>)) {
    if (!(DAYS as readonly string[]).includes(day)) throw new InputError("Name the days mon, tue, wed, thu, fri, sat and sun.", "hours");
    const periods = parseDay(text, `hours.${day}`);
    if (periods.length) out[day as Day] = periods;
    else delete out[day as Day];
  }
  return out;
}

/** What is stored on the site; anything unreadable counts as not filled in. */
export function readHours(stored: string | null): OpeningHours {
  if (!stored) return {};
  try {
    const raw = JSON.parse(stored) as Record<string, unknown>;
    const out: OpeningHours = {};
    for (const day of DAYS) {
      const list = raw[day];
      if (!Array.isArray(list)) continue;
      const periods = list.filter(
        (p): p is Period => !!p && typeof p === "object" && typeof (p as Period).from === "string" && typeof (p as Period).to === "string",
      );
      if (periods.length) out[day] = periods.map((p) => ({ from: p.from, to: p.to }));
    }
    return out;
  } catch {
    return {};
  }
}

export const storeHours = (hours: OpeningHours): string | null => {
  const days = DAYS.filter((d) => hours[d]?.length);
  return days.length ? JSON.stringify(Object.fromEntries(days.map((d) => [d, hours[d]]))) : null;
};

export const hoursText = (hours: OpeningHours): HoursText => Object.fromEntries(DAYS.map((d) => [d, formatDay(hours[d])])) as HoursText;

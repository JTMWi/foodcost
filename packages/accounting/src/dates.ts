/** ISO dates ("2027-03-31") and the little arithmetic on them the books need. All in UTC, so a time zone never moves a day. */
export const isIsoDate = (x: unknown): x is string => {
  if (typeof x !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(x)) return false;
  const d = new Date(`${x}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === x;
};

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The day before the same date a year later: a year that starts on 1 January ends on 31 December. */
export function yearEndFor(start: string): string {
  const d = new Date(`${start}T00:00:00Z`);
  // 29 February a year later is 1 March, so that year ends on 28 February.
  const next = new Date(Date.UTC(d.getUTCFullYear() + 1, d.getUTCMonth(), d.getUTCDate()));
  return addDays(next.toISOString().slice(0, 10), -1);
}

export const dayOf = (at: number): string => new Date(at).toISOString().slice(0, 10);

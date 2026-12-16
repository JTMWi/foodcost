import { InputError } from "@foodcost/db";

/** A name as typed: trimmed, single spaces, 1 to 120 characters. */
export function cleanName(raw: unknown, field = "name", what = "name"): string {
  const name = String(raw ?? "")
    .trim()
    .replace(/\s+/g, " ");
  if (!name) throw new InputError(`Give it a ${what}.`, field, { key: "Give it a {{what}}.", values: { what } });
  if (name.length > 120)
    throw new InputError(`Keep the ${what} under 120 characters.`, field, {
      key: "Keep the {{what}} under 120 characters.",
      values: { what },
    });
  return name;
}

/** Optional text: null when empty. */
export function optionalText(raw: unknown, field: string, max: number, what: string): string | null {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  if (text.length > max)
    throw new InputError(`Keep the ${what} under ${max} characters.`, field, {
      key: "Keep the {{what}} under {{max}} characters.",
      values: { what, max },
    });
  return text;
}

/** A real calendar date written as 2027-01-31, or null when left empty. */
export function optionalDate(raw: unknown, field: string): string | null {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const d = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null;
  if (!d || d.toISOString().slice(0, 10) !== text) throw new InputError("Use a date like 2027-01-31.", field);
  return text;
}

/** The day before an ISO date. */
export const dayBefore = (iso: string): string => new Date(Date.parse(`${iso}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

export const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

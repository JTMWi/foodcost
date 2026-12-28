import { numberFormatter, unitShort, dateLocale } from "@foodcost/ui";

/** Prices and amounts are written the way the business chose (setNumberFormat), else by the app's language, else the browser. */
export function money(cents: number | null | undefined, currency: string): string {
  if (cents == null) return "–";
  return numberFormatter({ style: "currency", currency }).format(cents / 100);
}
export const qty = (n: number) => numberFormatter({ maximumFractionDigits: 3 }).format(n);
/** Reads "1,5" and "1.5" alike. */
export const parseNumber = (s: string) => {
  const n = Number(s.replace(",", ".").trim());
  return s.trim() && Number.isFinite(n) ? n : null;
};
/** The units for a select, written the way the app's language writes them (the stored value is the same in every language). */
export const unitOptions = () => UNITS.map((u) => ({ value: u as string, label: unitShort(u) }));
export const UNITS = ["g", "kg", "ml", "cl", "dl", "l", "each", "tsp", "tbsp", "cup", "oz", "lb", "fl oz", "pt", "qt", "gal"] as const;
/** "3 Dec" this year, "3 Dec 2025" otherwise. */
export function shortDate(ms: number): string {
  const d = new Date(ms);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return new Intl.DateTimeFormat(dateLocale(), { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) }).format(d);
}
export const signedPercent = (p: number) => `${p > 0 ? "+" : ""}${numberFormatter({ maximumFractionDigits: 1 }).format(p)}%`;

/** This device's time zone, or null when the browser doesn't say. */
export function deviceTimeZone(): string | null {
  try {
    return new Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

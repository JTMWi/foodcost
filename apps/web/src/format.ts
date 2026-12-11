const cache = new Map<string, Intl.NumberFormat>();
export function money(cents: number | null | undefined, currency: string): string {
  if (cents == null) return "–";
  let f = cache.get(currency);
  if (!f) {
    f = new Intl.NumberFormat(undefined, { style: "currency", currency });
    cache.set(currency, f);
  }
  return f.format(cents / 100);
}
export const qty = (n: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 }).format(n);
/** Reads "1,5" and "1.5" alike. */
export const parseNumber = (s: string) => {
  const n = Number(s.replace(",", ".").trim());
  return s.trim() && Number.isFinite(n) ? n : null;
};
export const UNITS = ["g", "kg", "ml", "l", "each", "tsp", "tbsp", "cup", "oz", "lb", "fl oz", "pt", "qt", "gal"] as const;
/** "3 Dec" this year, "3 Dec 2025" otherwise. */
export function shortDate(ms: number): string {
  const d = new Date(ms);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) }).format(d);
}
export const signedPercent = (p: number) =>
  `${p > 0 ? "+" : ""}${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(p)}%`;

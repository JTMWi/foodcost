import { numberFormatter, unitShort, dateLocale } from "@foodcost/ui";

/** Prices and amounts are written the way the business chose (setNumberFormat), else by the app's language, else the browser. */
export function money(cents: number | null | undefined, currency: string): string {
  if (cents == null) return "–";
  return numberFormatter({ style: "currency", currency }).format(cents / 100);
}
export const qty = (n: number) => numberFormatter({ maximumFractionDigits: 3 }).format(n);
export const signedQty = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${qty(Math.abs(n))}`;
export const signedMoney = (cents: number, currency: string) =>
  `${cents > 0 ? "+" : cents < 0 ? "−" : ""}${money(Math.abs(cents), currency)}`;

/** "3 cases + 2 l", "20 l", "1 case". */
export function packsAndLoose(total: number, unit: string, packName: string | null, packSize: number | null): string {
  if (!packName || !packSize) return `${qty(total)} ${unitShort(unit)}`;
  const packs = Math.floor((total + 1e-9) / packSize);
  const loose = Math.round((total - packs * packSize) * 1000) / 1000;
  const p = packs ? `${packs} ${packs === 1 ? packName : plural(packName)}` : "";
  const l = loose || !packs ? `${qty(loose)} ${unitShort(unit)}` : "";
  return [p, l].filter(Boolean).join(" + ");
}

/** Good enough for pack names: case → cases, box → boxes, bottle → bottles. */
export const plural = (w: string) => (/(s|x|z|ch|sh)$/i.test(w) ? `${w}es` : `${w}s`);

export function time(ms: number): string {
  return new Intl.DateTimeFormat(dateLocale(), { hour: "2-digit", minute: "2-digit" }).format(ms);
}
export function dayAndTime(ms: number): string {
  const d = new Date(ms);
  const today = new Date();
  const same = d.toDateString() === today.toDateString();
  return same
    ? `today ${time(ms)}`
    : new Intl.DateTimeFormat(dateLocale(), {
        weekday: "short",
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      }).format(d);
}

/** Reads "1,5" and "1.5" alike; null for anything that is not a number. */
export const parseNumber = (s: string) => {
  const n = Number(s.replace(",", ".").trim());
  return s.trim() && Number.isFinite(n) ? n : null;
};
/** Today on this phone's clock, as an ISO date. */
export const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

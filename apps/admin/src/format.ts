import { dateLocale } from "@foodcost/ui";
/** "3 Dec" this year, "3 Dec 2025" otherwise. */
export function shortDate(ms: number): string {
  const d = new Date(ms);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return new Intl.DateTimeFormat(dateLocale(), { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) }).format(d);
}

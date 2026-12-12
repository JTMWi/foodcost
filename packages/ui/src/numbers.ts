/*
 * How numbers and prices are written: "€ 1,50" in Dutch, "1,50 €" in French, "€1.50" in English. The business may
 * choose ("nl", "fr", "en"); without a choice the app's own language decides when it is not English, and the
 * browser's setting is the last word (an English app on a Belgian phone still writes 1,50). Dates stay with the browser.
 */
import { language } from "./i18n";

let chosen = "";

/** What the business chose ("" for nothing); the apps call this when they know who is signed in. */
export function setNumberFormat(choice: string | null | undefined): void {
  chosen = choice ?? "";
}

/** The locale to give Intl for numbers and prices; undefined means the browser's. */
export function numberLocale(): string | undefined {
  if (chosen) return chosen;
  const lang = language();
  return lang && lang !== "en" ? lang : undefined;
}

/** A formatter for prices (`currency`) or plain numbers, made again only when the locale changes. */
const made = new Map<string, Intl.NumberFormat>();
export function numberFormatter(options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const locale = numberLocale();
  const key = `${locale ?? ""}|${JSON.stringify(options)}`;
  let f = made.get(key);
  if (!f) {
    f = new Intl.NumberFormat(locale, options);
    made.set(key, f);
  }
  return f;
}

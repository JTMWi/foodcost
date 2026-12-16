/*
 * How dates and times are written: in the app's language when it is not English ("3 dec." in Dutch, "3 déc." in French),
 * otherwise by the browser, as before. Day names, month names and the order of day and month follow the language; the
 * clock (24 hours or am/pm) stays with the browser for English. Every date or time a person reads asks for this locale.
 */
import { language } from "./i18n";

/** The locale to give Intl for dates and times; undefined means the browser's. */
export function dateLocale(): string | undefined {
  const lang = language();
  return lang && lang !== "en" ? lang : undefined;
}

import { type CompanyScope } from "@foodcost/db";
import { FR } from "./texts-fr.ts";
import { NL } from "./texts-nl.ts";

/*
 * Notifications in the language of the person they go to (ADR 0015, "server messages" and ADR 0033). A message is its English
 * text with `{{values}}`, written once in the code, and a language is a file of the same texts (`texts-nl.ts`): a text a
 * language lacks is sent in English. A value is a number, a word, another message (a part of the sentence), a list of
 * those (joined with commas) or, under a name that starts with `date`, a day "2026-12-16" that is written in the language.
 */
export type SayValue = string | number | Said | readonly SayValue[];
export interface Said {
  key: string;
  values?: Record<string, SayValue>;
}
/** A message: `S("{{count}} new shifts", { count: 2 })`. */
export const S = (key: string, values?: Record<string, SayValue>): Said => (values ? { key, values } : { key });

const CATALOGUES: Record<string, Record<string, string> | undefined> = { nl: NL, fr: FR };
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const ISO_DAY = /^\d{4}-\d\d-\d\d$/;

/** A day as it is written on a locked screen: "Mon 5 Dec" in English, "ma 5 dec" in Dutch. */
export function dayIn(language: string, day: string): string {
  const at = new Date(`${day}T00:00:00Z`);
  if (language === "en" || Number.isNaN(at.getTime()))
    return `${WEEKDAYS[(at.getUTCDay() + 6) % 7]} ${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;
  return new Intl.DateTimeFormat(language, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(at);
}

function valueText(language: string, name: string, value: SayValue | undefined): string {
  if (value === undefined) return "";
  if (Array.isArray(value)) return value.map((v) => valueText(language, name, v)).join(", ");
  if (typeof value === "object") return sayText(language, value as Said);
  if (typeof value === "string" && name.startsWith("date") && ISO_DAY.test(value)) return dayIn(language, value);
  return String(value);
}
/** The message in a language; English (the key itself) when that language has no text for it. */
export function sayText(language: string, say: Said): string {
  const text = language === "en" ? undefined : CATALOGUES[language]?.[say.key];
  return (text ?? say.key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => valueText(language, name, say.values?.[name]));
}
/** The texts of one language, for the checks. */
export const pushTexts = (language: string) => CATALOGUES[language] ?? {};

/** The language a person chose for themselves (`app.language`); English when they have not chosen one. */
export async function pushLanguage(scope: CompanyScope, userId: string): Promise<string> {
  const row = await scope
    .selectFrom("person_settings")
    .select("value")
    .where("user_id", "=", userId)
    .where("key", "=", "app.language")
    .executeTakeFirst();
  return row?.value && /^[a-z]{2}$/.test(row.value) ? row.value : "en";
}

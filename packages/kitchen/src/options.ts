import { isTimeZone, pruneChanges, updateRow, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { InputError } from "./errors.ts";

/**
 * Choices a business makes for itself, which used to be server settings in .env: how long its saves stay
 * under You, Changes, and the time zone its days are counted in. A business that has not chosen gets what
 * the server was started with (HISTORY_KEEP_MONTHS, and DEFAULT_TIME_ZONE when the business was made).
 */
export interface BusinessOptions {
  /** Months that saves can be looked at and undone; 0 keeps them for good. Price history is always kept. */
  historyKeepMonths: number;
  /** IANA name, e.g. "Europe/Brussels": decides which day a count, a delivery or a sale belongs to. */
  timeZone: string;
  /** How prices and amounts are written: "" follows the app's language, else "nl" (€ 1,50), "fr" (1,50 €) or "en" (€1.50). */
  numberFormat: NumberFormat;
  /** The allergen display of ADR 0028 (marks on recipe lines, the fold-out list, who checked). Off until the wording is reviewed. */
  allergenDisplay: boolean;
  /** Days ahead that planned production adds its ingredients to the suggested order list (ADR 0031). */
  lookAheadDays: number;
}
export const NUMBER_FORMATS = ["", "nl", "fr", "en"] as const;
export type NumberFormat = (typeof NUMBER_FORMATS)[number];
const NUMBER_KEY = "format.numbers";
const HISTORY_KEY = "history.keepMonths";
const ALLERGEN_KEY = "allergens.display";
const LOOK_AHEAD_KEY = "production.lookAheadDays";
export const HISTORY_KEEP_MAX = 120;
export const LOOK_AHEAD_DEFAULT = 7;
export const LOOK_AHEAD_MAX = 30;

/** Days ahead that planned production counts for orders: the business's choice, else 7. */
export async function getLookAheadDays(scope: CompanyScope): Promise<number> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", LOOK_AHEAD_KEY).executeTakeFirst();
  const n = row ? Number(row.value) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= LOOK_AHEAD_MAX ? n : LOOK_AHEAD_DEFAULT;
}

/** The business's own choice, or `fallback` (what the server was started with) when it made none. */
export async function historyKeepMonths(scope: CompanyScope, fallback: number): Promise<number> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", HISTORY_KEY).executeTakeFirst();
  const n = row ? Number(row.value) : NaN;
  return Number.isInteger(n) && n >= 0 && n <= HISTORY_KEEP_MAX ? n : fallback;
}

/** A month in milliseconds, as the clean-up counts it (a twelfth of a year). */
const MONTH = 30.44 * 86_400_000;
/**
 * The hourly clean-up for one business: saves older than the months it keeps are removed (price history
 * stays, see pruneChanges). Returns how many went and the months that applied; 0 months removes nothing.
 */
export async function pruneOldChanges(
  scope: CompanyScope,
  fallbackMonths: number,
  now = Date.now(),
): Promise<{ removed: number; months: number }> {
  const months = await historyKeepMonths(scope, fallbackMonths);
  return { months, removed: months > 0 ? await pruneChanges(scope, now - months * MONTH) : 0 };
}

export { isTimeZone };

/**
 * The VAT number of the business as it is kept: country letters and the rest without spaces or dots
 * ("BE0123456789"); null for nothing typed. A Belgian number is the enterprise number (10 digits, the last two
 * being 97 minus the first eight modulo 97) and may be typed without "BE" in a Belgian business; another
 * country's is only checked for its shape. This is the company's number: a place's own establishment unit number
 * (10 digits starting with 2) is on the site.
 */
export function cleanVatNumber(raw: unknown, country: string): string | null {
  if (raw == null) return null;
  if (typeof raw !== "string") throw new InputError("Give the VAT number as text.", "vatNumber");
  let text = raw.replace(/[\s.-]/g, "").toUpperCase();
  if (text === "") return null;
  if (/^\d{9,10}$/.test(text) && country.toUpperCase() === "BE") text = `BE${text}`;
  if (text.startsWith("BE")) {
    let digits = text.slice(2);
    if (/^\d{9}$/.test(digits)) digits = `0${digits}`;
    const ok = /^[01]\d{9}$/.test(digits) && 97 - (Number(digits.slice(0, 8)) % 97) === Number(digits.slice(8));
    if (!ok)
      throw new InputError(
        digits.startsWith("2") && digits.length === 10
          ? "That looks like the establishment unit number of one place. Give the VAT number of the business, such as BE 0123.456.749; the other one goes on the site."
          : "That is not a Belgian VAT number. It is BE and 10 digits, such as BE 0123.456.749: check for a typing mistake.",
        "vatNumber",
      );
    return `BE${digits}`;
  }
  if (!/^[A-Z]{2}(?=[A-Z0-9]*\d)[A-Z0-9]{2,12}$/.test(text))
    throw new InputError("Start the VAT number with the two letters of its country, such as BE 0123.456.749.", "vatNumber");
  return text;
}

/** As people write it: "BE 0123.456.749" for a Belgian number, anything else as kept. */
export function showVatNumber(kept: string | null): string {
  const m = kept?.match(/^BE(\d{4})(\d{3})(\d{3})$/);
  return m ? `BE ${m[1]}.${m[2]}.${m[3]}` : (kept ?? "");
}

const sitesOf = (scope: CompanyScope) =>
  scope
    .selectFrom("sites")
    .select(["id", "name", "time_zone"])
    .where("archived_at", "is", null)
    .orderBy("created_at")
    .orderBy("id")
    .execute();

/** The business's choice of number format; "" when it made none. */
export async function getNumberFormat(scope: CompanyScope): Promise<NumberFormat> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", NUMBER_KEY).executeTakeFirst();
  return NUMBER_FORMATS.find((f) => f === row?.value) ?? "";
}

/** True when the business switched the allergen display on (ADR 0028). Off for a business that never chose. */
export async function getAllergenDisplay(scope: CompanyScope): Promise<boolean> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", ALLERGEN_KEY).executeTakeFirst();
  return row?.value === "1";
}

export async function getOptions(scope: CompanyScope, defaults: { historyKeepMonths: number }): Promise<BusinessOptions> {
  const [first] = await sitesOf(scope);
  return {
    historyKeepMonths: await historyKeepMonths(scope, defaults.historyKeepMonths),
    timeZone: first?.time_zone ?? "Europe/Brussels",
    numberFormat: await getNumberFormat(scope),
    allergenDisplay: await getAllergenDisplay(scope),
    lookAheadDays: await getLookAheadDays(scope),
  };
}

/** Changes only what `input` names. The time zone goes on every site of the business and can be undone. */
export async function setOptions(
  scope: CompanyScope,
  ctx: ChangeContext,
  input: { historyKeepMonths?: unknown; timeZone?: unknown; numberFormat?: unknown; allergenDisplay?: unknown; lookAheadDays?: unknown },
  defaults: { historyKeepMonths: number },
  now = Date.now(),
): Promise<BusinessOptions> {
  if (input.historyKeepMonths != null) {
    const n = Number(input.historyKeepMonths);
    if (!Number.isInteger(n) || n < 0 || n > HISTORY_KEEP_MAX)
      throw new InputError(`Choose a whole number of months, at most ${HISTORY_KEEP_MAX}, or 0 to keep everything.`, "historyKeepMonths", {
        key: "Choose a whole number of months, at most {{HISTORY_KEEP_MAX}}, or 0 to keep everything.",
        values: { HISTORY_KEEP_MAX },
      });
    await scope
      .insertInto("company_settings", { key: HISTORY_KEY, value: String(n), updated_at: now })
      .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value: String(n), updated_at: now }))
      .execute();
  }
  if (input.lookAheadDays != null) {
    const n = Number(input.lookAheadDays);
    if (!Number.isInteger(n) || n < 1 || n > LOOK_AHEAD_MAX)
      throw new InputError(`Choose a whole number of days from 1 to ${LOOK_AHEAD_MAX}.`, "lookAheadDays", {
        key: "Choose a whole number of days from 1 to {{LOOK_AHEAD_MAX}}.",
        values: { LOOK_AHEAD_MAX },
      });
    await scope
      .insertInto("company_settings", { key: LOOK_AHEAD_KEY, value: String(n), updated_at: now })
      .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value: String(n), updated_at: now }))
      .execute();
  }
  if (input.numberFormat != null) {
    const choice = NUMBER_FORMATS.find((f) => f === input.numberFormat);
    if (choice === undefined) throw new InputError("Choose one of the number formats in the list.", "numberFormat");
    if (choice === "") await scope.deleteFrom("company_settings").where("key", "=", NUMBER_KEY).execute();
    else
      await scope
        .insertInto("company_settings", { key: NUMBER_KEY, value: choice, updated_at: now })
        .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value: choice, updated_at: now }))
        .execute();
  }
  if (input.allergenDisplay != null) {
    if (typeof input.allergenDisplay !== "boolean") throw new InputError("Choose on or off.", "allergenDisplay");
    const value = input.allergenDisplay ? "1" : "0";
    await scope
      .insertInto("company_settings", { key: ALLERGEN_KEY, value, updated_at: now })
      .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value, updated_at: now }))
      .execute();
  }
  if (input.timeZone != null) {
    const zone = String(input.timeZone).trim();
    if (!zone || !isTimeZone(zone)) throw new InputError("Choose a time zone from the list, such as Europe/Brussels.", "timeZone");
    for (const site of await sitesOf(scope))
      if (site.time_zone !== zone) await updateRow(scope, ctx, "sites", site.id, { time_zone: zone }, `Time zone of ${site.name}`);
  }
  return getOptions(scope, defaults);
}

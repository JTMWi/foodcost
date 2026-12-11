import { pruneChanges, updateRow, type ChangeContext, type CompanyScope } from "@foodcost/db";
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
}
const HISTORY_KEY = "history.keepMonths";
export const HISTORY_KEEP_MAX = 120;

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

export function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

const sitesOf = (scope: CompanyScope) =>
  scope
    .selectFrom("sites")
    .select(["id", "name", "time_zone"])
    .where("archived_at", "is", null)
    .orderBy("created_at")
    .orderBy("id")
    .execute();

export async function getOptions(scope: CompanyScope, defaults: { historyKeepMonths: number }): Promise<BusinessOptions> {
  const [first] = await sitesOf(scope);
  return { historyKeepMonths: await historyKeepMonths(scope, defaults.historyKeepMonths), timeZone: first?.time_zone ?? "Europe/Brussels" };
}

/** Changes only what `input` names. The time zone goes on every site of the business and can be undone. */
export async function setOptions(
  scope: CompanyScope,
  ctx: ChangeContext,
  input: { historyKeepMonths?: unknown; timeZone?: unknown },
  defaults: { historyKeepMonths: number },
  now = Date.now(),
): Promise<BusinessOptions> {
  if (input.historyKeepMonths != null) {
    const n = Number(input.historyKeepMonths);
    if (!Number.isInteger(n) || n < 0 || n > HISTORY_KEEP_MAX)
      throw new InputError(`Choose a whole number of months, at most ${HISTORY_KEEP_MAX}, or 0 to keep everything.`, "historyKeepMonths");
    await scope
      .insertInto("company_settings", { key: HISTORY_KEY, value: String(n), updated_at: now })
      .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value: String(n), updated_at: now }))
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

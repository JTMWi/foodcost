import {
  businessDate,
  ConflictError,
  createRow,
  InputError,
  isTimeZone,
  updateRow,
  type ChangeContext,
  type CompanyScope,
} from "@foodcost/db";
import { hoursText, parseHours, readHours, storeHours, type HoursText } from "./hours.ts";
import { cleanName, optionalText, sameName } from "./text.ts";

/**
 * The places people work: name, time zone, RSZ establishment number and opening hours. Every business starts
 * with one site ("Main"); more are added here. A site is archived, never deleted: stock, orders and events name it.
 */
export interface SiteView {
  id: string;
  name: string;
  timeZone: string;
  establishmentNumber: string | null;
  /** One text per weekday, "" when closed or not filled in. */
  hours: HoursText;
  /** Whether staff see each other's published shifts here, or only their own. */
  staffSeeColleagues: boolean;
  archived: boolean;
}
export interface SiteInput {
  name?: unknown;
  timeZone?: unknown;
  establishmentNumber?: unknown;
  hours?: unknown;
  staffSeeColleagues?: unknown;
  archived?: unknown;
}

const COLUMNS = ["id", "name", "time_zone", "establishment_number", "opening_hours", "staff_see_colleagues", "archived_at"] as const;
type Row = {
  id: string;
  name: string;
  time_zone: string;
  establishment_number: string | null;
  opening_hours: string | null;
  staff_see_colleagues: number;
  archived_at: number | null;
};
const view = (r: Row): SiteView => ({
  id: r.id,
  name: r.name,
  timeZone: r.time_zone,
  establishmentNumber: r.establishment_number,
  hours: hoursText(readHours(r.opening_hours)),
  staffSeeColleagues: r.staff_see_colleagues === 1,
  archived: r.archived_at != null,
});

const rows = (scope: CompanyScope) =>
  scope
    .selectFrom("sites")
    .select([...COLUMNS])
    .orderBy("created_at")
    .orderBy("id")
    .execute();

export async function listSites(scope: CompanyScope, opts: { archived?: boolean } = {}): Promise<SiteView[]> {
  return (await rows(scope)).filter((r) => opts.archived || r.archived_at == null).map(view);
}

/** Today's date where the business is (its first site's time zone). */
export async function todayOf(scope: CompanyScope, now = Date.now()): Promise<string> {
  const first = (await rows(scope)).find((r) => r.archived_at == null);
  return businessDate(now, first?.time_zone ?? "Europe/Brussels", 0);
}

function timeZone(raw: unknown): string {
  const zone = String(raw ?? "").trim();
  if (!zone || !isTimeZone(zone)) throw new InputError("Choose a time zone from the list, such as Europe/Brussels.", "timeZone");
  return zone;
}

function nameFree(all: Row[], name: string, except?: string) {
  if (all.some((r) => r.id !== except && r.archived_at == null && sameName(r.name, name)))
    throw new ConflictError(`There is already a site called ${name}.`, "name", {
      key: "There is already a site called {{name}}.",
      values: { name },
    });
}

export async function addSite(scope: CompanyScope, ctx: ChangeContext, input: SiteInput, now = Date.now()): Promise<SiteView> {
  const all = await rows(scope);
  const name = cleanName(input.name);
  nameFree(all, name);
  const id = crypto.randomUUID();
  await createRow(
    scope,
    ctx,
    "sites",
    {
      id,
      name,
      // A new site is where the others are, unless it says otherwise.
      time_zone:
        input.timeZone != null ? timeZone(input.timeZone) : (all.find((r) => r.archived_at == null)?.time_zone ?? "Europe/Brussels"),
      establishment_number: optionalText(input.establishmentNumber, "establishmentNumber", 40, "establishment number"),
      has_registered_till: 0,
      fiscal_mode: "none",
      commercial_name: null,
      receipt_address: null,
      receipt_language: null,
      till_cash: 1,
      business_day_starts_minute: 300,
      clock_rules: null,
      opening_hours: storeHours(parseHours(input.hours)),
      staff_see_colleagues: input.staffSeeColleagues === false ? 0 : 1,
      archived_at: null,
      created_at: now,
    },
    `Site ${name}`,
  );
  return (await listSites(scope, { archived: true })).find((s) => s.id === id)!;
}

/** Changes only what `input` names. */
export async function updateSite(
  scope: CompanyScope,
  ctx: ChangeContext,
  id: string,
  input: SiteInput,
  now = Date.now(),
): Promise<SiteView> {
  const all = await rows(scope);
  const site = all.find((r) => r.id === id);
  if (!site) throw new InputError("That site doesn't exist any more.", "id");
  const patch: Partial<{
    name: string;
    time_zone: string;
    establishment_number: string | null;
    opening_hours: string | null;
    staff_see_colleagues: number;
    archived_at: number | null;
  }> = {};
  if (input.name != null) {
    patch.name = cleanName(input.name);
    nameFree(all, patch.name, id);
  }
  if (input.timeZone != null) patch.time_zone = timeZone(input.timeZone);
  if (input.establishmentNumber !== undefined)
    patch.establishment_number = optionalText(input.establishmentNumber, "establishmentNumber", 40, "establishment number");
  if (input.hours != null) patch.opening_hours = storeHours(parseHours(input.hours, readHours(site.opening_hours)));
  if (input.staffSeeColleagues != null) {
    if (typeof input.staffSeeColleagues !== "boolean") throw new InputError("Choose yes or no.", "staffSeeColleagues");
    patch.staff_see_colleagues = input.staffSeeColleagues ? 1 : 0;
  }
  if (input.archived != null) {
    if (typeof input.archived !== "boolean") throw new InputError("Choose archived or not.", "archived");
    if (input.archived && site.archived_at == null) {
      if (all.filter((r) => r.archived_at == null).length === 1)
        throw new ConflictError("This is the only site. A business keeps at least one.", "archived");
      const places = await scope
        .selectFrom("stock_locations")
        .select("id")
        .where("site_id", "=", id)
        .where("archived_at", "is", null)
        .execute();
      if (places.length)
        throw new ConflictError(
          places.length === 1
            ? `${site.name} still has 1 stock place. Remove them under Stock first, so no stock is hidden with the site.`
            : `${site.name} still has ${places.length} stock places. Remove them under Stock first, so no stock is hidden with the site.`,
          "archived",
          places.length === 1
            ? {
                key: "{{name}} still has 1 stock place. Remove them under Stock first, so no stock is hidden with the site.",
                values: { name: site.name },
              }
            : {
                key: "{{name}} still has {{count}} stock places. Remove them under Stock first, so no stock is hidden with the site.",
                values: { name: site.name, count: places.length },
              },
        );
      patch.archived_at = now;
    } else if (!input.archived && site.archived_at != null) {
      nameFree(all, patch.name ?? site.name, id);
      patch.archived_at = null;
    }
  }
  await updateRow(scope, ctx, "sites", id, patch, `Site ${patch.name ?? site.name}`);
  return (await listSites(scope, { archived: true })).find((s) => s.id === id)!;
}

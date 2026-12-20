import { randomBytes } from "node:crypto";
import { InputError, type CompanyScope } from "@foodcost/db";

/**
 * The ordering page of a site (ADR 0042): one row per site, made the first time the owner looks. `code` is the secret part of the
 * public address, so a page that was shared too widely is closed by making a new code. A page is off until the owner switches it on.
 */
export interface OnlinePage {
  id: string;
  siteId: string;
  site: string;
  code: string;
  enabled: boolean;
  /** The least notice, in minutes, between ordering and pickup. */
  leadMinutes: number;
  updatedAt: number;
}
export const LEAD_DEFAULT = 30;
export const LEAD_MAX = 24 * 60;

export const newCode = (): string => randomBytes(24).toString("base64url");

const view = (r: {
  id: string;
  site_id: string;
  site: string;
  code: string;
  enabled: number;
  lead_minutes: number;
  updated_at: number;
}): OnlinePage => ({
  id: r.id,
  siteId: r.site_id,
  site: r.site,
  code: r.code,
  enabled: r.enabled === 1,
  leadMinutes: r.lead_minutes,
  updatedAt: Number(r.updated_at),
});

const pages = (scope: CompanyScope) =>
  scope
    .selectFrom("online_pages")
    .innerJoin("sites", "sites.id", "online_pages.site_id")
    .select([
      "online_pages.id as id",
      "online_pages.site_id as site_id",
      "sites.name as site",
      "online_pages.code as code",
      "online_pages.enabled as enabled",
      "online_pages.lead_minutes as lead_minutes",
      "online_pages.updated_at as updated_at",
    ]);

/** Every site's page, making the missing ones (off). */
export async function listPages(scope: CompanyScope, now = Date.now()): Promise<OnlinePage[]> {
  const sites = await scope.selectFrom("sites").select("id").where("archived_at", "is", null).execute();
  const have = new Set((await scope.selectFrom("online_pages").select("site_id").execute()).map((p) => p.site_id));
  for (const s of sites.filter((x) => !have.has(x.id)))
    await scope
      .insertInto("online_pages", {
        id: crypto.randomUUID(),
        site_id: s.id,
        code: newCode(),
        enabled: 0,
        lead_minutes: LEAD_DEFAULT,
        created_at: now,
        updated_at: now,
      })
      .execute();
  return (await pages(scope).orderBy("sites.name").execute()).map(view);
}

/** The page behind a public address, only while it is on. */
export async function pageByCode(scope: CompanyScope, code: string): Promise<OnlinePage | null> {
  const r = await pages(scope).where("online_pages.code", "=", code).where("online_pages.enabled", "=", 1).executeTakeFirst();
  return r ? view(r) : null;
}

/** Switches a site's page and sets its notice. A left-out field stays as it was. */
export async function setPage(
  scope: CompanyScope,
  siteId: string,
  input: { enabled?: unknown; leadMinutes?: unknown },
  now = Date.now(),
): Promise<OnlinePage> {
  await listPages(scope, now);
  const row = await scope.selectFrom("online_pages").select(["id"]).where("site_id", "=", siteId).executeTakeFirst();
  if (!row) throw new InputError("Choose the site.", "siteId");
  const set: { enabled?: number; lead_minutes?: number; updated_at: number } = { updated_at: now };
  if (input.enabled !== undefined) set.enabled = input.enabled === true ? 1 : 0;
  if (input.leadMinutes !== undefined) {
    const n = input.leadMinutes;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > LEAD_MAX)
      throw new InputError("The notice is a whole number of minutes, from 0 to 1,440.", "leadMinutes");
    set.lead_minutes = n;
  }
  await scope.updateTable("online_pages").set(set).where("id", "=", row.id).execute();
  return view(await pages(scope).where("online_pages.id", "=", row.id).executeTakeFirstOrThrow());
}

/** A new secret for the address: the old one stops working at once. */
export async function replaceCode(scope: CompanyScope, siteId: string, now = Date.now()): Promise<OnlinePage> {
  await listPages(scope, now);
  await scope.updateTable("online_pages").set({ code: newCode(), updated_at: now }).where("site_id", "=", siteId).execute();
  const r = await pages(scope).where("online_pages.site_id", "=", siteId).executeTakeFirst();
  if (!r) throw new InputError("Choose the site.", "siteId");
  return view(r);
}

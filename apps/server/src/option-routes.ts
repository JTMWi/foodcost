import type { Context, Hono } from "hono";
import { cleanVatNumber, getOptions, setOptions, showVatNumber } from "@foodcost/kitchen";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * What a business chooses for itself instead of the server's .env: how long its saves are kept and its time
 * zone, and what it is: its VAT number (on the company's own row, so read and written outside the company
 * transaction). Anyone in the business may read them; owners and admins change them.
 */
export function optionRoutes(app: Hono<Env>, k: Kit, defaults: { historyKeepMonths: number }) {
  const { db, allowed, refuse, changeContext, run, body, log } = k;
  const companyOf = (c: Context<Env>) =>
    db.kysely
      .selectFrom("companies")
      .select(["country", "vat_number"])
      .where("id", "=", c.get("member").companyId)
      .executeTakeFirstOrThrow();
  app.get("/options", async (c) => {
    const company = await companyOf(c);
    return c.json({ ...(await run(c, (s) => getOptions(s, defaults))), vatNumber: showVatNumber(company.vat_number) });
  });
  app.put("/options", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const input = await body<{
      historyKeepMonths?: unknown;
      timeZone?: unknown;
      vatNumber?: unknown;
      numberFormat?: unknown;
      lookAheadDays?: unknown;
    }>(c);
    const company = await companyOf(c);
    // Checked before anything is saved, so a wrong number changes nothing.
    const vatNumber = input.vatNumber === undefined ? company.vat_number : cleanVatNumber(input.vatNumber, company.country);
    const ctx = changeContext(c);
    const before = await run(c, (s) => getOptions(s, defaults));
    const after = await run(c, (s) => setOptions(s, ctx, input, defaults));
    // Keeping saves for a shorter time removes the older ones for good at the next hourly clean-up: worth a line in the log.
    if (after.historyKeepMonths !== before.historyKeepMonths)
      await log(c, "options.history_keep", { from: before.historyKeepMonths, to: after.historyKeepMonths });
    if (vatNumber !== company.vat_number) {
      await db.kysely.updateTable("companies").set({ vat_number: vatNumber }).where("id", "=", c.get("member").companyId).execute();
      await log(c, "options.vat_number", { set: vatNumber != null });
    }
    return c.json({ ...after, vatNumber: showVatNumber(vatNumber) });
  });
}

import { expect } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { checkLevels } from "../src/index.ts";

/**
 * Run at the end of every stock test file: whatever the tests did, each stock figure must still be what its
 * counts and movements add up to. A new way to change a level that forgets its event fails here.
 */
export async function levelsAgree(db: Db | undefined, admin: Db | undefined) {
  if (!db || !admin) return;
  const companies = await admin.kysely.selectFrom("companies").select("id").execute();
  for (const c of companies) {
    const check = await withCompany(db, c.id, (s) => checkLevels(s));
    expect(check.differences, `stock figures of company ${c.id} against its events`).toEqual([]);
  }
}

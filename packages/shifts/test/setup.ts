import { withCompany, type ChangeContext, type Db } from "@foodcost/db";
import type { TARGETS } from "@foodcost/db/testing";

/*
 * Two businesses with what a roster needs: sites, positions, people. Written straight into the tables, so
 * these tests need no other package. 4 January 2027 is a Monday.
 */
export const NOW = Date.UTC(2027, 0, 2, 12);
let n = 0;
export const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `r-${++n}`, now: NOW });
export const lastBatch = () => `r-${n}`;

export async function world(target: (typeof TARGETS)[number]) {
  const { db, admin, close } = await target.open();
  for (const id of ["a", "b"]) {
    await admin.kysely
      .insertInto("companies")
      .values({
        id,
        name: id,
        slug: id,
        country: "BE",
        currency: "EUR",
        prices_include_tax: 1,
        enterprise_number: null,
        employer_number: null,
      })
      .execute();
    for (const site of ["main", "bar", "closed"]) {
      await admin.kysely
        .insertInto("sites")
        .values({
          id: `${site}-${id}`,
          company_id: id,
          name: site,
          time_zone: "Europe/Brussels",
          establishment_number: null,
          has_registered_till: 0,
          business_day_starts_minute: 300,
          archived_at: site === "closed" ? 5 : null,
          created_at: 1,
        })
        .execute();
    }
    for (const name of ["cook", "server", "old"]) {
      await admin.kysely
        .insertInto("positions")
        .values({ id: `${name}-${id}`, company_id: id, name, archived_at: name === "old" ? 5 : null, created_at: 1 })
        .execute();
    }
    for (const name of ["Ann", "Bob", "Cy", "Gone"]) {
      await admin.kysely
        .insertInto("staff")
        .values({
          id: `${name.toLowerCase()}-${id}`,
          company_id: id,
          user_id: null,
          display_name: name,
          legal_name: null,
          email: null,
          phone: null,
          birth_date: null,
          nationality: null,
          national_number_sealed: null,
          iban_sealed: null,
          address_sealed: null,
          archived_at: name === "Gone" ? 5 : null,
          created_at: 1,
        })
        .execute();
    }
  }
  return { db, admin, close };
}
export const inCompany =
  (db: Db, id: string) =>
  <T>(fn: Parameters<typeof withCompany<T>>[2]) =>
    withCompany(db, id, fn);

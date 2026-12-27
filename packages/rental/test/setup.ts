import type { TARGETS } from "@foodcost/db/testing";

/* Two businesses, each with a site, and nothing on the floor yet. */
export const BY = { userId: "u1", source: "app" as const, batchId: "b1" };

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
    await admin.kysely
      .insertInto("sites")
      .values({
        id: `${id}-site`,
        company_id: id,
        name: "Main",
        time_zone: "Europe/Brussels",
        establishment_number: null,
        has_registered_till: 0,
        business_day_starts_minute: 300,
        commercial_name: null,
        receipt_address: null,
        receipt_language: null,
        opening_hours: null,
        clock_rules: null,
        archived_at: null,
        created_at: 0,
      })
      .execute();
  }
  return { db, admin, close };
}

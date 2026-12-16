import type { TARGETS } from "@foodcost/db/testing";

/* Two businesses with nothing in their books yet, written straight into the tables. */
export const NOW = Date.UTC(2027, 0, 2, 12);
export const BY = { userId: "u1" };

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
  }
  return { db, admin, close };
}

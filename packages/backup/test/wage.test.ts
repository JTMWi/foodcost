import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey, withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { applyBackup, decodeBackup, encodeBackup, gatherBackup } from "../src/index.ts";

/* An hourly wage is not in a backup file and a restore never writes one (John, 16 Dec). */
const sealer = sealerFromKey(Buffer.alloc(32, 7).toString("base64"));
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: "w1" });

for (const target of TARGETS) {
  describe(`wage and backups on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    beforeAll(async () => {
      ({ db, admin, close } = await target.open());
      await admin.kysely
        .insertInto("companies")
        .values({
          id: "a",
          name: "A",
          slug: "a",
          country: "BE",
          currency: "EUR",
          prices_include_tax: 1,
          enterprise_number: null,
          employer_number: null,
        })
        .execute();
      await withCompany(db, "a", async (s) => {
        await s
          .insertInto("sites", {
            id: "site-1",
            name: "Main",
            time_zone: "Europe/Brussels",
            establishment_number: null,
            has_registered_till: 0,
            business_day_starts_minute: 300,
            clock_rules: null,
            archived_at: null,
            created_at: 1,
          })
          .execute();
        await s
          .insertInto("staff", {
            id: "staff-1",
            user_id: null,
            display_name: "Sam",
            legal_name: "Sam Peeters",
            email: null,
            phone: null,
            birth_date: "2005-03-01",
            nationality: "BE",
            national_number_sealed: null,
            iban_sealed: null,
            address_sealed: null,
            archived_at: null,
            created_at: 1,
          })
          .execute();
        await s
          .insertInto("employment_contracts", {
            id: "ctr-1",
            staff_id: "staff-1",
            site_id: "site-1",
            joint_committee: "302",
            worker_type: "STU",
            starts_on: "2026-12-01",
            ends_on: null,
            weekly_minutes: 600,
            hourly_wage_cents: 1350,
            function_class: "1",
            written: 1,
            flexi_agreement_signed_on: null,
            via_agency: 0,
            variable_roster: 0,
            created_at: 1,
          })
          .execute();
      });
    }, 30_000);
    afterAll(async () => close?.());

    it("leaves the wage out of the file and leaves the one here alone at a restore", async () => {
      const bytes = await encodeBackup(
        await withCompany(db, "a", (s) => gatherBackup(s, { id: "a", name: "A", currency: "EUR", pricesIncludeTax: true })),
        "",
      );
      const b = await decodeBackup(bytes, []);
      expect(b.tables.employment_contracts).toHaveLength(1);
      expect("hourly_wage_cents" in b.tables.employment_contracts[0]!).toBe(false);
      expect(JSON.stringify(b)).not.toContain("hourly_wage");
      // The contract is gone and comes back: no wage, to be typed again.
      await withCompany(db, "a", (s) => s.deleteFrom("employment_contracts").execute());
      await withCompany(db, "a", (s) => applyBackup(s, ctx(), b, { defaultChoice: "backup" }, sealer));
      const back = await withCompany(db, "a", (s) => s.selectFrom("employment_contracts").select(["id", "hourly_wage_cents"]).execute());
      expect(back).toEqual([{ id: "ctr-1", hourly_wage_cents: null }]);
    });
  });
}

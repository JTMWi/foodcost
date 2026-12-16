import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRow, deleteRow, scrubHistory, undoChange, updateRow, withCompany, type ChangeContext, type Db } from "../src/index.ts";
import { TARGETS } from "../src/testing.ts";

/* An hourly wage is never kept in the change history (John, 16 Dec): no change row holds it, and an undo can not bring one back. */
const now = 1_765_000_000_000;
let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `h${++n}` });
const contract = (wage: number | null) => ({
  id: "ctr-1",
  staff_id: "staff-1",
  site_id: "site-1",
  joint_committee: "302",
  worker_type: "STU",
  starts_on: "2026-12-01",
  ends_on: null,
  weekly_minutes: 600,
  hourly_wage_cents: wage,
  function_class: "1",
  written: 1,
  flexi_agreement_signed_on: null,
  via_agency: 0,
  variable_roster: 0,
  created_at: now,
});

for (const target of TARGETS) {
  describe(`wage out of the history on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const changes = () => withCompany(db, "a", (s) => s.selectFrom("changes").selectAll().orderBy("seq").execute());
    const wage = () =>
      withCompany(db, "a", (s) =>
        s.selectFrom("employment_contracts").select("hourly_wage_cents").where("id", "=", "ctr-1").executeTakeFirst(),
      );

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
            created_at: now,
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
            created_at: now,
          })
          .execute();
      });
    }, 30_000);
    afterAll(async () => close?.());

    it("keeps the wage out of every change row, and a wage-only edit leaves no line", async () => {
      await withCompany(db, "a", (s) => createRow(s, ctx(), "employment_contracts", contract(1350) as never, "Contract"));
      await withCompany(db, "a", (s) => updateRow(s, ctx(), "employment_contracts", "ctr-1", { hourly_wage_cents: 1400 }, "Contract"));
      const before = (await changes()).length;
      expect(before).toBe(1);
      await withCompany(db, "a", (s) => updateRow(s, ctx(), "employment_contracts", "ctr-1", { weekly_minutes: 900 }, "Contract"));
      expect((await wage())!.hourly_wage_cents).toBe(1400);
      const all = await changes();
      expect(all).toHaveLength(2);
      for (const c of all) expect(`${c.before} ${c.after}`).not.toContain("hourly_wage");
    });

    it("an undo puts back everything but the wage, and a deleted contract comes back without one", async () => {
      const last = (await changes()).at(-1)!;
      await withCompany(db, "a", (s) => undoChange(s, ctx(), last.id));
      expect((await wage())!.hourly_wage_cents).toBe(1400);
      await withCompany(db, "a", (s) => deleteRow(s, ctx(), "employment_contracts", "ctr-1", "Contract"));
      const del = (await changes()).at(-1)!;
      await withCompany(db, "a", (s) => undoChange(s, ctx(), del.id));
      expect((await wage())!.hourly_wage_cents).toBeNull();
    });

    it("removes change rows written before the rule that still hold a wage", async () => {
      const rows = await changes();
      const old = rows[0]!;
      // A row as an older version wrote it cannot be made here (the history is never rewritten), so it is written whole.
      await withCompany(db, "a", (s) =>
        s
          .insertInto("changes", {
            id: "old-1",
            batch_id: "old",
            user_id: "u1",
            source: "app",
            entity: "employment_contracts",
            entity_id: "ctr-1",
            op: "update",
            label: "Contract",
            before: null,
            after: JSON.stringify({ ...JSON.parse(old.after!), hourly_wage_cents: 1350 }),
            reverts: null,
            at: now,
          })
          .execute(),
      );
      expect(await withCompany(db, "a", (s) => scrubHistory(s))).toBe(1);
      expect(await withCompany(db, "a", (s) => scrubHistory(s))).toBe(0);
      expect(JSON.stringify(await changes())).not.toContain("hourly_wage");
    });
  });
}

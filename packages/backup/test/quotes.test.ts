import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey, withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { applyBackup, decodeBackup, encodeBackup, gatherBackup } from "../src/index.ts";

/* Quotes travel in the file with the menu part: a quote that is gone comes back whole, with the versions that were sent and the answers. */
const sealer = sealerFromKey(Buffer.alloc(32, 7).toString("base64"));
let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `q${++n}` });
const company = (id: string) => ({ id, name: `Business ${id}`, currency: "EUR", pricesIncludeTax: true });

for (const target of TARGETS) {
  describe(`quotes in a backup on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    beforeAll(async () => {
      ({ db, admin, close } = await target.open());
      for (const c of ["a", "b"]) {
        await admin.kysely
          .insertInto("companies")
          .values({
            id: c,
            name: `Business ${c}`,
            slug: c,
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
            id: `site-${c}`,
            company_id: c,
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
      }
      await withCompany(db, "a", async (s) => {
        await s
          .insertInto("quote_contacts", {
            id: "c1",
            name: "Ann",
            business: null,
            vat_number: null,
            email: null,
            phone: null,
            address: null,
            language: "nl",
            archived_at: null,
            created_at: 1,
          })
          .execute();
        await s
          .insertInto("quotes", {
            id: "q1",
            year: 2026,
            number: 1,
            site_id: "site-a",
            contact_id: "c1",
            status: "accepted",
            language: "nl",
            audience: "private",
            service: "served",
            title: "Party",
            event_day: "2027-01-10",
            event_minute: 1080,
            guests: 20,
            event_address: null,
            valid_until: null,
            note: null,
            deposit_percent: 30,
            sale_id: null,
            deposit_sale_id: null,
            plan_ids: null,
            paid_at_till: 0,
            work: null,
            created_by: "u1",
            created_at: 1,
            updated_at: 2,
          })
          .execute();
        await s
          .insertInto("quote_lines", {
            id: "l1",
            quote_id: "q1",
            position: 0,
            heading: null,
            kind: "free",
            menu_item_id: null,
            name: "Buffet",
            qty: 20,
            unit_cents: 2500,
            vat_percent: 12,
            cost_cents: 900,
            note: null,
          })
          .execute();
        await s
          .insertInto("quote_versions", { id: "v1", quote_id: "q1", number: 1, snapshot: "{}", hash: "abc", sent_by: "u1", sent_at: 3 })
          .execute();
        await s
          .insertInto("quote_answers", {
            id: "a1",
            quote_id: "q1",
            version_id: "v1",
            answer: "accepted",
            source: "link",
            name: "Ann",
            message: null,
            recorded_by: null,
            answered_at: 4,
          })
          .execute();
      });
    }, 60_000);
    afterAll(async () => {
      await close?.();
    });
    const fileOf = async (c: string) =>
      decodeBackup(await encodeBackup(await withCompany(db, c, (s) => gatherBackup(s, company(c))), ""), []);
    const count = (t: "quotes" | "quote_lines" | "quote_versions" | "quote_answers" | "quote_contacts") =>
      withCompany(db, "a", async (s) => (await s.selectFrom(t).select("id").execute()).length);

    it("puts them in the file and brings back what is gone, once", async () => {
      const b = await fileOf("a");
      expect(b.tables.quotes.map((r) => r.id)).toEqual(["q1"]);
      expect(b.tables.quote_versions).toHaveLength(1);
      // A sent quote can't be deleted here (that is the point), so a second one is added to the file only.
      const again = (t: "quote_contacts" | "quotes" | "quote_lines" | "quote_versions" | "quote_answers", over: Record<string, unknown>) =>
        b.tables[t].push({ ...b.tables[t][0]!, ...over });
      again("quote_contacts", { id: "c2" });
      again("quotes", { id: "q2", number: 2, contact_id: "c2" });
      again("quote_lines", { id: "l2", quote_id: "q2" });
      again("quote_versions", { id: "v2", quote_id: "q2" });
      again("quote_answers", { id: "a2", quote_id: "q2", version_id: "v2" });
      const done = await withCompany(db, "a", (s) => applyBackup(s, ctx(), b, {}, sealer));
      expect(done.quotes).toBe(1);
      expect([
        await count("quote_contacts"),
        await count("quotes"),
        await count("quote_lines"),
        await count("quote_versions"),
        await count("quote_answers"),
      ]).toEqual([2, 2, 2, 2, 2]);
      await expect(withCompany(db, "a", (s) => applyBackup(s, ctx(), b, {}, sealer))).rejects.toThrow(/already here/);
    });

    it("never goes into another business", async () => {
      const b = await fileOf("a");
      const done = await withCompany(db, "b", (s) => applyBackup(s, ctx(), b, {}, sealer)).catch(() => null);
      const there = await withCompany(db, "b", async (s) => (await s.selectFrom("quotes").select("id").execute()).length);
      expect(there).toBe(0);
      expect(done?.quotes ?? 0).toBe(0);
    });
  });
}

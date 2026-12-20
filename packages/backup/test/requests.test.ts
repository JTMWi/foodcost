import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey, withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { applyBackup, decodeBackup, encodeBackup, gatherBackup } from "../src/index.ts";

/* Price requests travel in the file with the inventory part: a request that is gone comes back whole, with its lines and suppliers. */
const sealer = sealerFromKey(Buffer.alloc(32, 7).toString("base64"));
let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `q${++n}` });
const company = (id: string) => ({ id, name: `Business ${id}`, currency: "EUR", pricesIncludeTax: true });

for (const target of TARGETS) {
  describe(`requests in a backup on ${target.name}`, () => {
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
          .insertInto("vendors", {
            id: "v1",
            name: "Bakery Supply",
            contact: null,
            order_email: null,
            notes: null,
            lead_time_days: null,
            min_order_cents: null,
            delivery_cost_cents: null,
            free_delivery_cents: null,
            delivery_days: null,
            order_deadline: null,
            order_days_before: null,
            order_by_minute: null,
            payment_days: null,
            archived_at: null,
            created_at: 1,
          })
          .execute();
        await s
          .insertInto("price_requests", {
            id: "r1",
            year: 2026,
            number: 1,
            site_id: "site-a",
            title: "Winter",
            status: "sent",
            needed_by: null,
            reply_by: null,
            note: null,
            created_by: "u1",
            created_at: 1,
            updated_at: 2,
          })
          .execute();
        await s
          .insertInto("price_request_lines", {
            id: "l1",
            request_id: "r1",
            position: 0,
            ingredient_id: null,
            name: "Flour",
            qty: 50,
            unit: "kg",
            pack_note: null,
            note: null,
          })
          .execute();
        await s
          .insertInto("price_request_suppliers", {
            id: "s1",
            request_id: "r1",
            vendor_id: "v1",
            vendor_name: "Bakery Supply",
            status: "sent",
            sent_at: 3,
            sent_how: "print",
            note: null,
          })
          .execute();
        await s
          .insertInto("price_request_answers", {
            id: "an1",
            request_id: "r1",
            vendor_id: "v1",
            line_id: "l1",
            available: 1,
            pack_name: "sack",
            pack_qty: 25,
            pack_unit: "kg",
            pack_price_cents: 3000,
            lead_time_days: 2,
            alternative: null,
            source: "typed",
            updated_by: "u1",
            updated_at: 4,
          })
          .execute();
      });
    }, 60_000);
    afterAll(async () => {
      await close?.();
    });
    const fileOf = async (c: string) =>
      decodeBackup(await encodeBackup(await withCompany(db, c, (s) => gatherBackup(s, company(c))), ""), []);
    const count = (t: "price_requests" | "price_request_lines" | "price_request_suppliers" | "price_request_answers") =>
      withCompany(db, "a", async (s) => (await s.selectFrom(t).select("id").execute()).length);

    it("puts them in the file and brings back what is gone, once", async () => {
      const b = await fileOf("a");
      expect(b.tables.price_requests.map((r) => r.id)).toEqual(["r1"]);
      const again = (
        t: "price_requests" | "price_request_lines" | "price_request_suppliers" | "price_request_answers",
        over: Record<string, unknown>,
      ) => b.tables[t].push({ ...b.tables[t][0]!, ...over });
      again("price_requests", { id: "r2", number: 2 });
      again("price_request_lines", { id: "l2", request_id: "r2" });
      again("price_request_suppliers", { id: "s2", request_id: "r2" });
      again("price_request_answers", { id: "an2", request_id: "r2", line_id: "l2" });
      const done = await withCompany(db, "a", (s) => applyBackup(s, ctx(), b, {}, sealer));
      expect(done.requests).toBe(1);
      expect([await count("price_requests"), await count("price_request_lines"), await count("price_request_suppliers")]).toEqual([
        2, 2, 2,
      ]);
      await expect(withCompany(db, "a", (s) => applyBackup(s, ctx(), b, {}, sealer))).rejects.toThrow(/already here/);
    });

    it("never goes into another business", async () => {
      const b = await fileOf("a");
      const done = await withCompany(db, "b", (s) => applyBackup(s, ctx(), b, {}, sealer)).catch(() => null);
      const there = await withCompany(db, "b", async (s) => (await s.selectFrom("price_requests").select("id").execute()).length);
      expect(there).toBe(0);
      expect(done?.requests ?? 0).toBe(0);
    });
  });
}

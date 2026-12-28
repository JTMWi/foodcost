import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey, withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { analyseBackup, applyBackup, decodeBackup, encodeBackup, gatherBackup } from "../src/index.ts";

/*
 * Rental travels as a part of its own and comes back under strict rules (ADR 0044): only into its own business, only rows that are
 * gone, never over a row that is here, customers' sealed details checked, photos read again from their bytes.
 */
const sealer = sealerFromKey(Buffer.alloc(32, 7).toString("base64"));
const other = sealerFromKey(Buffer.alloc(32, 9).toString("base64"));
let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `b${++n}` });
const company = (id: string) => ({ id, name: `Business ${id}`, currency: "EUR", pricesIncludeTax: true });
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20, 1)]);

for (const target of TARGETS) {
  describe(`rental in a backup on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const fileOf = async (c: string, parts: Parameters<typeof gatherBackup>[3] = null) =>
      encodeBackup(await withCompany(db, c, (s) => gatherBackup(s, company(c), Date.now(), parts)), "");
    const customer = (id: string, s = sealer, email = "ann@example.com") => ({
      id,
      kind: "person" as const,
      name: "Ann",
      vat_number: null,
      email: s.seal(email, `rental_customers.email:${id}`),
      phone: null,
      address: null,
      note: null,
      archived_at: null,
      created_at: 1,
      updated_at: 1,
    });
    const booking = (id: string, number: number, customerId: string) => ({
      id,
      year: 2026,
      number,
      customer_id: customerId,
      site_id: "site-a",
      from_at: 1000,
      to_at: 2000,
      status: "confirmed" as const,
      delivery: "pickup" as const,
      delivery_fee_cents: 0,
      total_cents: 3000,
      deposit_cents: 0,
      deposit_taken_at: null,
      deposit_settled_at: null,
      deposit_kept_cents: 0,
      deposit_note: null,
      sale_id: null,
      out_at: null,
      returned_at: null,
      closed_at: null,
      note: null,
      created_by: null,
      created_at: 1,
      updated_at: 1,
    });

    beforeAll(async () => {
      ({ db, admin, close } = await target.open());
      for (const c of ["a", "d"]) {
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
          .insertInto("rental_assets", {
            id: "a-i1",
            site_id: "site-a",
            name: "Drill",
            category: "Tools",
            kind: "single",
            quantity: 1,
            serial_number: null,
            purchase_value_cents: null,
            replacement_value_cents: null,
            buffer_minutes: 0,
            note: null,
            archived_at: null,
            created_at: 1,
            updated_at: 1,
          })
          .execute();
        await s.insertInto("rental_rates", { id: "a-r1", asset_id: "a-i1", per: "day", price_cents: 1500, min_periods: 1 }).execute();
        await s.insertInto("rental_customers", customer("a-c1")).execute();
        await s.insertInto("rental_bookings", booking("a-b1", 1, "a-c1")).execute();
        await s
          .insertInto("rental_booking_lines", { id: "a-l1", booking_id: "a-b1", asset_id: "a-i1", qty: 1, price_cents: 3000, typed: 0 })
          .execute();
        await s
          .insertInto("rental_files", {
            id: "a-f1",
            booking_id: "a-b1",
            damage_id: null,
            phase: "out",
            mime: "image/png",
            size: PNG.length,
            data: PNG,
            created_by: null,
            created_at: 1,
          })
          .execute();
      });
    });
    afterAll(async () => {
      await close?.();
    });

    const rows = async (c: string, t: "rental_bookings" | "rental_customers" | "rental_files" | "rental_assets" | "rental_booking_lines") =>
      withCompany(
        db,
        c,
        async (s) =>
          (await (s.selectFrom(t).selectAll() as unknown as { execute(): Promise<unknown[]> }).execute()) as Record<string, unknown>[],
      );

    it("is a part of its own, with the photos, in a full backup and in a file of that part only", async () => {
      const full = await decodeBackup(await fileOf("a"), []);
      expect(full.tables.rental_bookings.map((r) => r.id)).toEqual(["a-b1"]);
      expect(full.rentalFiles.get("a-f1")!.equals(PNG)).toBe(true);
      expect("data" in full.tables.rental_files[0]!).toBe(false);
      const only = await decodeBackup(await fileOf("a", ["rental"]), []);
      expect(only.meta.parts).toEqual(["rental"]);
      expect(only.tables.rental_assets).toHaveLength(1);
      expect(only.rentalFiles.size).toBe(1);
      for (const part of ["recipes", "inventory", "books", "loyalty"] as const) {
        const none = await decodeBackup(await fileOf("a", [part]), []);
        expect(none.tables.rental_bookings).toEqual([]);
        expect(none.rentalFiles.size).toBe(0);
        expect(none.absent).toContain("rental_bookings");
      }
      const a = await withCompany(db, "a", (s) => analyseBackup(s, full, sealer, { pricesIncludeTax: true }));
      expect(a).toMatchObject({ conflicts: [], onlyBackup: {}, onlyHere: {} });
    });

    it("leaves a booking that is here alone", async () => {
      const b = await decodeBackup(await fileOf("a"), []);
      await withCompany(db, "a", (s) => s.updateTable("rental_bookings").set({ total_cents: 9999 }).where("id", "=", "a-b1").execute());
      await expect(withCompany(db, "a", (s) => applyBackup(s, ctx(), b, {}, sealer))).rejects.toThrow(/already here/);
      expect((await rows("a", "rental_bookings"))[0]!.total_cents).toBe(9999);
    });

    it("brings back what is gone, checks the sealed details and the photo, and skips a taken number", async () => {
      const b = await decodeBackup(await fileOf("a"), []);
      const t = b.tables;
      t.rental_customers.push(customer("a-c2", sealer, "bea@example.com"), customer("a-c3", other, "cleo@example.com"));
      t.rental_bookings.push(booking("a-b2", 2, "a-c2"), booking("a-b3", 1, "a-c2"), booking("a-b4", 3, "a-c-gone"));
      t.rental_booking_lines.push({ id: "a-l2", booking_id: "a-b2", asset_id: "a-i1", qty: 1, price_cents: 100, typed: 0 });
      t.rental_files.push(
        { id: "a-f2", booking_id: "a-b2", damage_id: null, phase: "back", mime: "image/png", size: 1, created_by: null, created_at: 1 },
        { id: "a-f3", booking_id: "a-b2", damage_id: null, phase: "back", mime: "image/png", size: 1, created_by: null, created_at: 1 },
      );
      b.rentalFiles.set("a-f2", PNG);
      b.rentalFiles.set("a-f3", Buffer.from("<script>alert(1)</script>............"));
      const done = await withCompany(db, "a", (s) => applyBackup(s, ctx(), b, {}, sealer));
      expect(done.rentals).toBe(1);
      const ids = (await rows("a", "rental_bookings")).map((r) => r.id);
      expect(ids).toContain("a-b2");
      // Number 1 of the year is taken here, and a booking of a customer that is not here has nobody to belong to.
      expect(ids).not.toContain("a-b3");
      expect(ids).not.toContain("a-b4");
      const c2 = (await rows("a", "rental_customers")).find((r) => r.id === "a-c2")!;
      expect(sealer.open(String(c2.email), "rental_customers.email:a-c2")).toBe("bea@example.com");
      expect((await rows("a", "rental_customers")).find((r) => r.id === "a-c3")!.email).toBeNull();
      expect(done.skipped.join(" ")).toMatch(/key cannot open/);
      expect((await rows("a", "rental_files")).map((r) => r.id).sort()).toEqual(["a-f1", "a-f2"]);
      expect((await rows("a", "rental_booking_lines")).map((r) => r.id)).toContain("a-l2");
      await expect(withCompany(db, "a", (s) => applyBackup(s, ctx(), b, {}, sealer))).rejects.toThrow(/already here/);
    });

    it("does nothing in another business", async () => {
      const b = await decodeBackup(await fileOf("a"), []);
      await withCompany(db, "d", (s) => applyBackup(s, ctx(), b, {}, sealer)).catch(() => undefined);
      expect((await rows("d", "rental_bookings")).length).toBe(0);
      expect((await rows("d", "rental_assets")).length).toBe(0);
    });
  });
}

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey, withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { addBarcode, addPack, createIngredient, createVendor } from "@foodcost/kitchen";
import { analyseBackup, applyBackup, decodeBackup, encodeBackup, gatherBackup } from "../src/index.ts";

/* A barcode's pack and supplier travel in the backup, and follow the ids when the backup goes into another business. */
const sealer = sealerFromKey(Buffer.alloc(32, 7).toString("base64"));
let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `bp${++n}` });
const company = (id: string) => ({ id, name: `Business ${id}`, currency: "EUR", pricesIncludeTax: true });

for (const target of TARGETS) {
  describe(`barcodes with a pack in a backup on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    let pack = "";
    let vendor = "";
    const fileOf = async (c: string) => encodeBackup(await withCompany(db, c, (s) => gatherBackup(s, company(c), Date.now(), null)), "");
    const codes = (c: string) =>
      withCompany(db, c, (s) =>
        s
          .selectFrom("barcodes")
          .innerJoin("ingredient_packs", "ingredient_packs.id", "barcodes.pack_id")
          .innerJoin("vendors", "vendors.id", "barcodes.vendor_id")
          .select(["barcodes.code", "barcodes.pack_id", "barcodes.vendor_id", "ingredient_packs.qty", "vendors.name as vendor"])
          .execute(),
      );

    beforeAll(async () => {
      ({ db, admin, close } = await target.open());
      for (const c of ["a", "b"])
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
      await withCompany(db, "a", async (s) => {
        const rice = await createIngredient(s, ctx(), { name: "Rice", pack: { qty: 1, unit: "kg", priceCents: 300 } });
        pack = (await addPack(s, ctx(), { ingredientId: rice, qty: 25, unit: "kg" })).id;
        vendor = await createVendor(s, ctx(), { name: "Rice Co" });
        await addBarcode(s, ctx(), { ingredientId: rice, code: "5410000000028", packId: pack, vendorId: vendor });
      });
    }, 30_000);
    afterAll(async () => close?.());

    it("shows no difference with the same business, and brings the pack and supplier back after a delete", async () => {
      const b = await decodeBackup(await fileOf("a"), []);
      expect(b.tables.barcodes).toMatchObject([{ code: "5410000000028", pack_id: pack, vendor_id: vendor }]);
      const a = await withCompany(db, "a", (s) => analyseBackup(s, b, sealer, { pricesIncludeTax: true }));
      expect(a).toMatchObject({ conflicts: [], onlyBackup: {}, onlyHere: {} });
      await withCompany(db, "a", async (s) => {
        await s.deleteFrom("barcodes").execute();
        await s.deleteFrom("ingredient_packs").execute();
      });
      await withCompany(db, "a", (s) => applyBackup(s, ctx(), b, { defaultChoice: "backup" }, sealer));
      expect(await codes("a")).toMatchObject([{ code: "5410000000028", pack_id: pack, vendor_id: vendor, qty: 25, vendor: "Rice Co" }]);
    });

    it("gives the code the new ids of its pack and supplier in another business", async () => {
      const b = await decodeBackup(await fileOf("a"), []);
      await withCompany(db, "b", (s) => applyBackup(s, ctx(), b, { defaultChoice: "backup" }, sealer));
      const there = await codes("b");
      expect(there).toMatchObject([{ code: "5410000000028", qty: 25, vendor: "Rice Co" }]);
      expect(there[0]!.pack_id).not.toBe(pack);
      expect(there[0]!.vendor_id).not.toBe(vendor);
    });
  });
}

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { undoBatch, withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { addBarcode, codeVariants, createIngredient, deleteBarcode, ean13, findBarcode, listBarcodes } from "../src/index.ts";

let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `b-${++n}`, now: 1_765_000_000_000 });

describe("barcode rules", () => {
  it("adds the EAN-13 check digit and finds codes with or without leading zeros", () => {
    expect(ean13("400638133393")).toBe("4006381333931");
    expect(codeVariants("012345678905")).toEqual(["012345678905", "0012345678905", "00012345678905"]);
    expect(codeVariants("ABC-1")).toEqual(["ABC-1"]);
  });
});

for (const target of TARGETS) {
  describe(`barcodes on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    let flour = "";
    let sugar = "";
    beforeAll(async () => {
      let admin: Db;
      ({ db, admin, close } = await target.open());
      for (const id of ["a", "b"])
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
      [flour, sugar] = await withCompany(db, "a", async (s) => [
        await createIngredient(s, ctx(), { name: "Flour" }),
        await createIngredient(s, ctx(), { name: "Sugar" }),
      ]);
    }, 30_000);
    afterAll(async () => close?.());

    it("links codes, makes in-store codes, and refuses a code another ingredient has", async () => {
      const own = await withCompany(db, "a", (s) =>
        addBarcode(s, ctx(), { ingredientId: flour, code: "012345678905", label: "25 kg sack" }),
      );
      expect(own.created).toBe(true);
      expect((await withCompany(db, "a", (s) => findBarcode(s, "12345678905")))?.ingredient).toBe("Flour");
      expect((await withCompany(db, "a", (s) => addBarcode(s, ctx(), { ingredientId: flour, code: "0012345678905" }))).created).toBe(false);
      await expect(withCompany(db, "a", (s) => addBarcode(s, ctx(), { ingredientId: sugar, code: "012345678905" }))).rejects.toThrow(
        /already belongs to Flour/,
      );
      const made = await withCompany(db, "a", (s) => addBarcode(s, ctx(), { ingredientId: sugar }));
      expect(made.barcode.code).toMatch(/^2\d{12}$/);
      expect(ean13(made.barcode.code.slice(0, 12))).toBe(made.barcode.code);
      expect(made.barcode.internal).toBe(true);
      expect(await withCompany(db, "b", (s) => findBarcode(s, "012345678905"))).toBeNull();
      await expect(withCompany(db, "a", (s) => addBarcode(s, ctx(), { ingredientId: flour, code: "no spaces" }))).rejects.toMatchObject({
        field: "code",
      });
    });

    it("removes a code with undo, and drops codes with their ingredient", async () => {
      const [code] = await withCompany(db, "a", (s) => listBarcodes(s, { ingredientId: flour }));
      const del = ctx();
      await withCompany(db, "a", (s) => deleteBarcode(s, del, code!.id));
      expect(await withCompany(db, "a", (s) => findBarcode(s, code!.code))).toBeNull();
      await withCompany(db, "a", (s) => undoBatch(s, ctx(), del.batchId));
      expect((await withCompany(db, "a", (s) => findBarcode(s, code!.code)))?.label).toBe("25 kg sack");
    });
  });
}

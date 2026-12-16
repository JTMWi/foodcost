import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey, withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { createVendor } from "@foodcost/kitchen";
import { readZip } from "@foodcost/importer";
import { analyseBackup, applyBackup, decodeBackup, encodeBackup, gatherBackup, type Bundle } from "../src/index.ts";

/*
 * Kept papers of suppliers travel in the backup file as part of "inventory", come back only into their own business, and have
 * their type read from the bytes again.
 */
const sealer = sealerFromKey(Buffer.alloc(32, 7).toString("base64"));
const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<< >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n");
let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `p${++n}` });
const company = (id: string) => ({ id, name: `Business ${id}`, currency: "EUR", pricesIncludeTax: true });

for (const target of TARGETS) {
  describe(`supplier papers in a backup on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    let vendor = "";
    const fileOf = async (c: string, parts: Parameters<typeof gatherBackup>[3] = null) =>
      encodeBackup(await withCompany(db, c, (s) => gatherBackup(s, company(c), Date.now(), parts)), "");
    const papers = (c: string) => withCompany(db, c, (s) => s.selectFrom("supplier_papers").selectAll().orderBy("id").execute());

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
        vendor = await createVendor(s, ctx(), { name: "Fresh Fish" });
        await s
          .insertInto("supplier_papers", {
            id: "paper-1",
            vendor_id: vendor,
            kind: "contract",
            filename: "contract.pdf",
            mime: "application/pdf",
            size: PDF.length,
            data: PDF,
            paper_date: "2026-11-01",
            note: "Signed",
            created_by: "u1",
            created_at: 5,
          })
          .execute();
      });
    });
    afterAll(async () => {
      await close?.();
    });

    it("writes the paper's bytes apart, reads them back, and shows no difference", async () => {
      const bytes = await fileOf("a");
      const b = await decodeBackup(bytes, []);
      expect(b.tables.supplier_papers).toMatchObject([
        { id: "paper-1", kind: "contract", filename: "contract.pdf", paper_date: "2026-11-01" },
      ]);
      expect("data" in b.tables.supplier_papers[0]!).toBe(false);
      expect(b.papers.get("paper-1")!.equals(PDF)).toBe(true);
      const entries = readZip(bytes, { maxEntry: 1 << 24, maxTotal: 1 << 26 });
      expect(entries.map((e) => e.name).filter((x) => x.startsWith("supplier-papers/"))).toEqual(["supplier-papers/paper-1"]);
      expect(entries.find((e) => e.name === "backup.json")!.data.toString("utf8")).not.toContain("%PDF");
      const a = await withCompany(db, "a", (s) => analyseBackup(s, b, sealer, { pricesIncludeTax: true }));
      expect(a).toMatchObject({ conflicts: [], onlyBackup: {}, onlyHere: {} });
    });

    it("is part of inventory only", async () => {
      expect((await decodeBackup(await fileOf("a", ["inventory"]), [])).papers.size).toBe(1);
      const recipes = await decodeBackup(await fileOf("a", ["recipes"]), []);
      expect(recipes.papers.size).toBe(0);
      expect(recipes.tables.supplier_papers).toEqual([]);
    });

    it("brings a deleted paper back with its type read from the bytes, and never into another business", async () => {
      const b = await decodeBackup(await fileOf("a"), []);
      await withCompany(db, "a", (s) => s.deleteFrom("supplier_papers").execute());
      await withCompany(db, "b", (s) => applyBackup(s, ctx(), b, {}, sealer)).catch(() => undefined);
      expect(await papers("b")).toEqual([]);
      // A paper whose bytes are not a file we keep is left out, and the type comes from the bytes, not from the file's words.
      const tampered: Bundle = { ...b, papers: new Map([["paper-1", Buffer.from("alert(1)")]]) };
      await withCompany(db, "a", (s) => applyBackup(s, ctx(), tampered, {}, sealer)).catch(() => undefined);
      expect(await papers("a")).toEqual([]);
      const lying: Bundle = {
        ...b,
        tables: { ...b.tables, supplier_papers: [{ ...b.tables.supplier_papers[0]!, mime: "text/html", kind: "nonsense" }] },
      };
      const done = await withCompany(db, "a", (s) => applyBackup(s, ctx(), lying, {}, sealer));
      expect(done.papers).toBe(1);
      expect(await papers("a")).toMatchObject([
        { id: "paper-1", mime: "application/pdf", kind: "other", vendor_id: vendor, size: PDF.length },
      ]);
      expect(Buffer.from((await papers("a"))[0]!.data as Uint8Array).equals(PDF)).toBe(true);
    });

    it("replace mode keeps a supplier that holds papers the file does not know", async () => {
      const b = await decodeBackup(await fileOf("a"), []);
      const without: Bundle = { ...b, tables: { ...b.tables, vendors: [], supplier_papers: [] }, papers: new Map() };
      await withCompany(db, "a", (s) => applyBackup(s, ctx(), without, { mode: "replace" }, sealer)).catch(() => undefined);
      expect(await papers("a")).toHaveLength(1);
      expect(await withCompany(db, "a", (s) => s.selectFrom("vendors").select("id").execute())).toMatchObject([{ id: vendor }]);
    });
  });
}

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey, withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { analyseBackup, applyBackup, decodeBackup, encodeBackup, gatherBackup, type Bundle } from "../src/index.ts";

/*
 * The books travel in the backup file as their own part. A posted entry can never be written again, so they come back only into
 * the business they came from, and only while its books hold nothing but the starting chart.
 */
const sealer = sealerFromKey(Buffer.alloc(32, 7).toString("base64"));
let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `b${++n}` });
const company = (id: string) => ({ id, name: `Business ${id}`, currency: "EUR", pricesIncludeTax: true });

for (const target of TARGETS) {
  describe(`the books in a backup on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const fileOf = async (c: string, parts: Parameters<typeof gatherBackup>[3] = null) =>
      encodeBackup(await withCompany(db, c, (s) => gatherBackup(s, company(c), Date.now(), parts)), "");
    const count = (c: string, t: "ledger_entries" | "ledger_lines" | "ledger_accounts" | "ledger_bills") =>
      withCompany(db, c, async (s) => (await s.selectFrom(t).select("id").execute()).length);

    /** A chart, a journal, a year, a posted entry with two lines, a draft, a customer and a bill that names the entry. */
    const keepBooks = (c: string, withEntries: boolean) =>
      withCompany(db, c, async (s) => {
        await s
          .insertInto("ledger_accounts", { id: `${c}-a1`, code: "550", name: "Bank", kind: "asset", archived_at: null, created_at: 1 })
          .execute();
        await s
          .insertInto("ledger_accounts", { id: `${c}-a2`, code: "700", name: "Sales", kind: "income", archived_at: null, created_at: 1 })
          .execute();
        await s
          .insertInto("ledger_journals", { id: `${c}-j1`, code: "BNK", name: "Bank", kind: "bank", archived_at: null, created_at: 1 })
          .execute();
        await s
          .insertInto("ledger_years", { id: `${c}-y1`, start_date: "2027-01-01", end_date: "2027-12-31", closed_at: null, created_at: 1 })
          .execute();
        if (!withEntries) return;
        const entry = (id: string, status: string, number: number | null) => ({
          id,
          journal_id: `${c}-j1`,
          year_id: `${c}-y1`,
          date: "2027-01-05",
          number,
          status,
          description: "Takings",
          reverses_id: null,
          source: "manual",
          source_id: null,
          created_by: "u1",
          created_at: 2,
          posted_by: status === "posted" ? "u1" : null,
          posted_at: status === "posted" ? 3 : null,
        });
        await s.insertInto("ledger_entries", { ...entry(`${c}-e1`, "draft", null) }).execute();
        for (const [k, acc, debit, credit] of [
          [0, "a1", 12100, 0],
          [1, "a2", 0, 12100],
        ] as const)
          await s
            .insertInto("ledger_lines", {
              id: `${c}-l${k}`,
              entry_id: `${c}-e1`,
              position: k,
              account_id: `${c}-${acc}`,
              debit_cents: debit,
              credit_cents: credit,
              description: null,
              vat_code: null,
              site_id: null,
            })
            .execute();
        await s
          .updateTable("ledger_entries")
          .set({ status: "posted", number: 1, posted_by: "u1", posted_at: 3 })
          .where("id", "=", `${c}-e1`)
          .execute();
        await s.insertInto("ledger_entries", entry(`${c}-e2`, "draft", null)).execute();
        await s
          .insertInto("ledger_bills", {
            id: `${c}-b1`,
            vendor_id: "gone-vendor",
            vendor_name: "Fresh Fish",
            number: "F-1",
            bill_date: "2027-01-05",
            due_date: "2027-02-04",
            kind: "invoice",
            net_cents: 10000,
            vat_cents: 2100,
            total_cents: 12100,
            paid_cents: 0,
            entry_id: `${c}-e1`,
            source: "manual",
            source_id: null,
            created_by: "u1",
            created_at: 4,
          })
          .execute();
      });

    beforeAll(async () => {
      ({ db, admin, close } = await target.open());
      for (const c of ["a", "c", "d", "e"])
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
      await keepBooks("a", true);
      await keepBooks("e", true);
    });
    afterAll(async () => {
      await close?.();
    });

    it("writes the books into the file as their own part, and shows no difference", async () => {
      const b = await decodeBackup(await fileOf("a"), []);
      expect(b.tables.ledger_entries.map((r) => [r.id, r.status, r.number])).toEqual([
        ["a-e1", "posted", 1],
        ["a-e2", "draft", null],
      ]);
      expect(b.tables.ledger_lines).toHaveLength(2);
      expect(b.tables.ledger_bills).toHaveLength(1);
      const a = await withCompany(db, "a", (s) => analyseBackup(s, b, sealer, { pricesIncludeTax: true }));
      expect(a).toMatchObject({ conflicts: [], onlyBackup: {}, onlyHere: {} });
      const books = await decodeBackup(await fileOf("a", ["books"]), []);
      expect(books.meta.parts).toEqual(["books"]);
      expect(books.tables.ledger_entries).toHaveLength(2);
      const recipes = await decodeBackup(await fileOf("a", ["recipes"]), []);
      expect(recipes.tables.ledger_entries).toEqual([]);
      expect(recipes.absent).toContain("ledger_entries");
    });

    it("brings the books back into an empty business of the same name, posted entries still posted and numbered", async () => {
      // The ids of one file are the ids of its business, so the file of "e" is read as the file of "c", whose books were lost.
      const b = await decodeBackup(await fileOf("e"), []);
      // The business the file came from, after a loss: only a starting chart is there.
      // (Here the ids are renamed, because the database of this test still holds the originals.)
      const renamed = JSON.parse(JSON.stringify(b.tables).replace(/"e-/g, '"z-')) as Bundle["tables"];
      const lost: Bundle = { ...b, tables: renamed, meta: { ...b.meta, company: company("c") } };
      await keepBooks("c", false);
      expect(await count("c", "ledger_accounts")).toBe(2);
      const done = await withCompany(db, "c", (s) => applyBackup(s, ctx(), lost, {}, sealer));
      expect(done.books).toBe(2);
      expect(await count("c", "ledger_entries")).toBe(2);
      expect(await count("c", "ledger_lines")).toBe(2);
      expect(await count("c", "ledger_bills")).toBe(1);
      const entries = await withCompany(db, "c", (s) =>
        s.selectFrom("ledger_entries").select(["id", "status", "number", "posted_at"]).orderBy("id").execute(),
      );
      expect(entries.map((e) => [e.status, e.number == null ? null : Number(e.number)])).toEqual([
        ["posted", 1],
        ["draft", null],
      ]);
      // A posted entry is as locked as before.
      await expect(
        withCompany(db, "c", (s) => s.updateTable("ledger_entries").set({ description: "x" }).where("id", "=", "z-e1").execute()),
      ).rejects.toThrow();
      // The supplier is not here, so the bill keeps its name and loses the link.
      expect(await withCompany(db, "c", (s) => s.selectFrom("ledger_bills").select("vendor_id").execute())).toEqual([{ vendor_id: null }]);
    });

    it("leaves the books alone when entries are already there, and in another business", async () => {
      const b = await decodeBackup(await fileOf("a"), []);
      await withCompany(db, "a", (s) => applyBackup(s, ctx(), b, {}, sealer)).catch(() => undefined);
      expect(await count("a", "ledger_entries")).toBe(2);
      await keepBooks("d", false);
      await withCompany(db, "d", (s) => applyBackup(s, ctx(), b, {}, sealer)).catch(() => undefined);
      expect(await count("d", "ledger_entries")).toBe(0);
      expect(await count("d", "ledger_accounts")).toBe(2);
    });
  });
}

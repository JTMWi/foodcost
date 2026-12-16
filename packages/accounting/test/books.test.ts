import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  accountLedger,
  addAccount,
  addYear,
  archiveAccount,
  closeYear,
  createDraft,
  deleteDraft,
  getEntry,
  journalExport,
  listAccounts,
  listEntries,
  listJournals,
  listYears,
  postEntry,
  reverseEntry,
  setUpBooks,
  trialBalance,
  updateDraft,
  type Account,
  type Journal,
  type Year,
} from "../src/index.ts";
import { BY, NOW, world } from "./setup.ts";

/*
 * The books, worked by hand. NOW is 2 January 2027. The first year of business a is 2027; business b has its own books and
 * must never see a's. A purchase of EUR 121.00 with 21% VAT: 440 suppliers credit 121.00, 601 purchases debit 100.00,
 * 411 VAT to recover debit 21.00.
 */
for (const target of TARGETS) {
  describe(`books on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    let admin: Awaited<ReturnType<typeof world>>["admin"];
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const b = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "b", fn);
    let acc: Record<string, Account>;
    let jr: Record<string, Journal>;
    let y2027: Year;

    beforeAll(async () => {
      ({ db, admin, close } = await world(target));
      y2027 = await a((s) => setUpBooks(s, {}, NOW));
      acc = Object.fromEntries((await a(listAccounts)).map((x) => [x.code, x]));
      jr = Object.fromEntries((await a(listJournals)).map((x) => [x.code, x]));
    }, 60_000);
    afterAll(async () => close());

    const purchase = (date = "2027-01-05", cents = 12100) => ({
      journalId: jr.PUR!.id,
      date,
      description: "Soup stock from Metro",
      lines: [
        { accountId: acc["601"]!.id, debitCents: Math.round(cents / 1.21) },
        { accountId: acc["411"]!.id, debitCents: cents - Math.round(cents / 1.21), vatCode: "A" },
        { accountId: acc["440"]!.id, creditCents: cents },
      ],
    });

    it("sets up once: a chart, five journals and the first year", async () => {
      expect(y2027).toMatchObject({ start: "2027-01-01", end: "2027-12-31", closed: false });
      expect((await a(listAccounts)).length).toBeGreaterThan(40);
      expect((await a(listJournals)).map((j) => j.code)).toEqual(["BNK", "CSH", "MISC", "PUR", "SAL"]);
      await expect(a((s) => setUpBooks(s, {}, NOW))).rejects.toThrow("The books are already set up.");
      expect(await b(listAccounts)).toEqual([]);
    });

    it("adds an account with a number nobody has, and a kind from the number", async () => {
      const added = await a((s) => addAccount(s, { code: "6130", name: "Accountant's fees" }, NOW));
      expect(added).toMatchObject({ code: "6130", kind: "expense", archived: false });
      await expect(a((s) => addAccount(s, { code: "6130", name: "Again" }, NOW))).rejects.toThrow(
        "There is already an account with that number.",
      );
      await expect(a((s) => addAccount(s, { code: "99", name: "Short" }, NOW))).rejects.toThrow("An account number is 3 to 8 digits");
      await expect(a((s) => addAccount(s, { code: "8000", name: "Class eight" }, NOW))).rejects.toThrow(
        "An account number is 3 to 8 digits",
      );
      await expect(a((s) => addAccount(s, { code: "6131", name: " " }, NOW))).rejects.toThrow("Write the name of the account.");
      // Another business may use the same number.
      await b((s) => setUpBooks(s, { start: "2027-04-01" }, NOW));
      expect((await b(listYears))[0]).toMatchObject({ start: "2027-04-01", end: "2028-03-31" });
      await b((s) => addAccount(s, { code: "6130", name: "Own" }, NOW));
    });

    it("keeps a draft that does not balance, and posts it only when it does", async () => {
      const draft = await a((s) => createDraft(s, { ...purchase(), lines: purchase().lines.slice(0, 2) }, BY, NOW));
      expect(draft).toMatchObject({ status: "draft", number: null, ref: "PUR draft", totalCents: 12100 });
      await expect(a((s) => postEntry(s, draft.id, BY, NOW))).rejects.toThrow("The entry does not balance: debits are 121.00 more.");
      const fixed = await a((s) => updateDraft(s, draft.id, purchase()));
      expect(fixed.lines).toHaveLength(3);
      const posted = await a((s) => postEntry(s, draft.id, BY, NOW));
      expect(posted).toMatchObject({ status: "posted", number: 1, ref: "PUR/2027/0001", postedBy: "u1", postedAt: NOW });
      // The lines come back in the order they were written.
      expect(posted.lines!.map((l) => [l.accountCode, l.debitCents, l.creditCents, l.vatCode])).toEqual([
        ["601", 10000, 0, null],
        ["411", 2100, 0, "A"],
        ["440", 0, 12100, null],
      ]);
    });

    it("numbers each journal and year on its own, without gaps", async () => {
      const second = await a(async (s) => postEntry(s, (await createDraft(s, purchase("2027-01-06"), BY, NOW)).id, BY, NOW));
      expect(second.number).toBe(2);
      const bank = await a(async (s) =>
        postEntry(
          s,
          (
            await createDraft(
              s,
              {
                journalId: jr.BNK!.id,
                date: "2027-01-10",
                description: "Paid Metro",
                lines: [
                  { accountId: acc["440"]!.id, debitCents: 12100 },
                  { accountId: acc["550"]!.id, creditCents: 12100 },
                ],
              },
              BY,
              NOW,
            )
          ).id,
          BY,
          NOW,
        ),
      );
      expect(bank).toMatchObject({ number: 1, ref: "BNK/2027/0001" });
      // A deleted draft leaves no hole: it never had a number.
      const gone = await a((s) => createDraft(s, purchase("2027-01-07"), BY, NOW));
      await a((s) => deleteDraft(s, gone.id));
      const third = await a(async (s) => postEntry(s, (await createDraft(s, purchase("2027-01-08"), BY, NOW)).id, BY, NOW));
      expect(third.number).toBe(3);
    });

    it("refuses any change to a posted entry or its lines, in the database itself", async () => {
      const posted = (await a((s) => listEntries(s, { status: "posted" }))).entries[0]!;
      await expect(a((s) => updateDraft(s, posted.id, purchase()))).rejects.toThrow("A posted entry cannot be changed");
      await expect(a((s) => deleteDraft(s, posted.id))).rejects.toThrow("A posted entry cannot be changed");
      // Straight SQL, as a bug or a person with the database would try it.
      const kysely = admin.kysely;
      await expect(
        kysely.updateTable("ledger_entries").set({ description: "Changed" }).where("id", "=", posted.id).execute(),
      ).rejects.toThrow(/posted entry cannot be changed/);
      await expect(kysely.deleteFrom("ledger_entries").where("id", "=", posted.id).execute()).rejects.toThrow(
        /posted entry cannot be changed/,
      );
      await expect(kysely.updateTable("ledger_lines").set({ debit_cents: 1 }).where("entry_id", "=", posted.id).execute()).rejects.toThrow(
        /lines of a posted entry cannot be changed/,
      );
      await expect(kysely.deleteFrom("ledger_lines").where("entry_id", "=", posted.id).execute()).rejects.toThrow(
        /lines of a posted entry cannot be changed/,
      );
      await expect(
        kysely
          .insertInto("ledger_lines")
          .values({
            id: "x",
            company_id: "a",
            entry_id: posted.id,
            position: 9,
            account_id: acc["601"]!.id,
            debit_cents: 1,
            credit_cents: 0,
            description: null,
            vat_code: null,
            site_id: null,
          })
          .execute(),
      ).rejects.toThrow(/lines of a posted entry cannot be changed/);
      expect((await a((s) => getEntry(s, posted.id))).description).toBe(posted.description);
    });

    it("reverses an entry once, with a new posted entry that takes it back", async () => {
      const first = (await a((s) => listEntries(s, { journalId: jr.PUR!.id, status: "posted" }))).entries.find((e) => e.number === 1)!;
      const rev = await a((s) => reverseEntry(s, first.id, { date: "2027-01-20" }, BY, NOW));
      expect(rev).toMatchObject({ status: "posted", reversesId: first.id, source: "reversal", number: 4, date: "2027-01-20" });
      expect(rev.description).toBe("Reversal of PUR/2027/0001: Soup stock from Metro");
      expect(rev.lines!.map((l) => [l.accountCode, l.debitCents, l.creditCents])).toEqual([
        ["601", 0, 10000],
        ["411", 0, 2100],
        ["440", 12100, 0],
      ]);
      expect((await a((s) => getEntry(s, first.id))).reversedById).toBe(rev.id);
      await expect(a((s) => reverseEntry(s, first.id, {}, BY, NOW))).rejects.toThrow("This entry was already reversed.");
      await expect(a((s) => reverseEntry(s, rev.id, {}, BY, NOW))).rejects.toThrow("This entry is itself a reversal.");
      const draft = await a((s) => createDraft(s, purchase(), BY, NOW));
      await expect(a((s) => reverseEntry(s, draft.id, {}, BY, NOW))).rejects.toThrow("Only a posted entry can be reversed.");
      await a((s) => deleteDraft(s, draft.id));
    });

    it("refuses an entry on a day no year covers, in a hidden account, or with an account that is not ours", async () => {
      await expect(a((s) => createDraft(s, purchase("2028-01-02"), BY, NOW))).rejects.toThrow(
        "No financial year covers 2028-01-02. Add the year first.",
      );
      await expect(a((s) => createDraft(s, { ...purchase(), date: "soon" }, BY, NOW))).rejects.toThrow("Choose the date of the entry.");
      await expect(a((s) => createDraft(s, { ...purchase(), description: " " }, BY, NOW))).rejects.toThrow("Write the description.");
      await expect(a((s) => createDraft(s, { ...purchase(), journalId: "nope" }, BY, NOW))).rejects.toThrow("Choose a journal.");
      const theirJournal = (await b(listJournals))[0]!;
      await expect(a((s) => createDraft(s, { ...purchase(), journalId: theirJournal.id }, BY, NOW))).rejects.toThrow("Choose a journal.");
      const theirs = (await b(listAccounts))[0]!;
      const foreign = purchase();
      foreign.lines[0] = { accountId: theirs.id, debitCents: 10000 };
      await expect(a((s) => createDraft(s, foreign, BY, NOW))).rejects.toThrow("One of the accounts does not exist.");
      // A hidden account takes no new posting; a draft made before it was hidden shows the problem when posted.
      const draft = await a((s) => createDraft(s, purchase("2027-02-01"), BY, NOW));
      await a((s) => archiveAccount(s, acc["601"]!.id, true, NOW));
      await expect(a((s) => postEntry(s, draft.id, BY, NOW))).rejects.toThrow("Account 601 is hidden: choose another or show it again.");
      await a((s) => archiveAccount(s, acc["601"]!.id, false));
      await a((s) => deleteDraft(s, draft.id));
    });

    it("adds a trial balance that balances, and a ledger with a running balance", async () => {
      const t = await a((s) => trialBalance(s, y2027.id));
      expect(t.debitCents).toBe(t.creditCents);
      // PUR 1 and 2 (121.00 each), a reversal of 1, PUR 3, and the payment of 121.00:
      // 440 suppliers: credits 3 × 121.00, debits 121.00 (paid) + 121.00 (reversal).
      const suppliers = t.rows.find((r) => r.code === "440")!;
      expect(suppliers).toMatchObject({ debitCents: 24200, creditCents: 36300, balanceCents: -12100 });
      expect(t.rows.find((r) => r.code === "550")).toMatchObject({ debitCents: 0, creditCents: 12100 });
      expect(t.rows.find((r) => r.code === "601")).toMatchObject({ debitCents: 30000, creditCents: 10000 });
      const ledger = await a((s) => accountLedger(s, acc["440"]!.id, y2027.id));
      expect(ledger.map((l) => [l.ref, l.balanceCents])).toEqual([
        ["PUR/2027/0001", -12100],
        ["PUR/2027/0002", -24200],
        ["PUR/2027/0003", -36300],
        ["BNK/2027/0001", -24200],
        ["PUR/2027/0004", -12100],
      ]);
      // Up to a day: only what was posted by then.
      expect((await a((s) => trialBalance(s, y2027.id, "2027-01-06"))).rows.find((r) => r.code === "440")!.creditCents).toBe(24200);
      expect(await b((s) => trialBalance(s, y2027.id))).toEqual({ rows: [], debitCents: 0, creditCents: 0 });
    });

    it("exports every posted line for the accountant", async () => {
      const x = await a((s) => journalExport(s, y2027.id, jr.BNK!.id));
      expect(x.header[0]).toBe("Journal");
      expect(x.rows).toEqual([
        ["BNK", "1", "2027-01-10", "440", "Suppliers", "Paid Metro", "121.00", "", ""],
        ["BNK", "1", "2027-01-10", "550", "Bank", "Paid Metro", "", "121.00", ""],
      ]);
    });

    it("adds the next year, closes years in order, and refuses a close with drafts", async () => {
      const y2028 = await a((s) => addYear(s, {}, NOW));
      expect(y2028).toMatchObject({ start: "2028-01-01", end: "2028-12-31" });
      await expect(a((s) => closeYear(s, y2028.id, NOW))).rejects.toThrow("Close the earlier years first.");
      const draft = await a((s) => createDraft(s, purchase("2027-03-01"), BY, NOW));
      await expect(a((s) => closeYear(s, y2027.id, NOW))).rejects.toThrow("Post or delete the 1 draft entry in this year first.");
      await a((s) => deleteDraft(s, draft.id));
      await a((s) => closeYear(s, y2027.id, NOW));
      await expect(a((s) => closeYear(s, y2027.id, NOW))).rejects.toThrow("That financial year is already closed.");
      await expect(a((s) => createDraft(s, purchase("2027-03-01"), BY, NOW))).rejects.toThrow("That financial year is closed.");
      // A new year's numbers start again at 1.
      const first = await a(async (s) => postEntry(s, (await createDraft(s, purchase("2028-01-04"), BY, NOW)).id, BY, NOW));
      expect(first.ref).toBe("PUR/2028/0001");
      await expect(a((s) => addYear(s, { end: "2030-09-01" }, NOW))).rejects.toThrow("A financial year is at most 18 months.");
      expect((await a(listYears)).map((y) => y.closed)).toEqual([true, false]);
    });
  });
}

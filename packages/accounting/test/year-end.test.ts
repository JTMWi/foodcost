import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  closeAndCarry,
  createDraft,
  listAccounts,
  listJournals,
  listYears,
  postEntry,
  setUpBooks,
  trialBalance,
  yearEndCheck,
  type Account,
} from "../src/index.ts";
import { BY, NOW, world } from "./setup.ts";

/*
 * Year end, worked by hand. 2027: capital paid in 100.00 on the bank (550 D, 100 C); a sale of 50.00 in cash on the bank (550 D, 7003 C);
 * a cost of 20.00 paid from the bank (613 D, 550 C). Result 30.00 profit. The opening entry of 2028: 550 D 130.00, 100 C 100.00, 140 C 30.00.
 */
for (const target of TARGETS) {
  describe(`closing a year on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    let acc: Record<string, Account>;
    let journal: string;
    let yearId: string;
    let n = 0;
    const entry = (date: string, lines: [string, number, number][], post = true) =>
      a(async (s) => {
        const d = await createDraft(
          s,
          {
            journalId: journal,
            date,
            description: "x",
            lines: lines.map(([c, d, k]) => ({ accountId: acc[c]!.id, debitCents: d, creditCents: k })),
          },
          BY,
          NOW + n++,
        );
        if (post) await postEntry(s, d.id, BY, NOW + n++);
        return d.id;
      });

    beforeAll(async () => {
      ({ db, close } = await world(target));
      yearId = (await a((s) => setUpBooks(s, {}, NOW))).id;
      acc = Object.fromEntries((await a(listAccounts)).map((x) => [x.code, x]));
      journal = (await a(listJournals)).find((j) => j.kind === "misc")!.id;
      await entry("2027-01-03", [
        ["550", 10000, 0],
        ["100", 0, 10000],
      ]);
      await entry("2027-02-01", [
        ["550", 5000, 0],
        ["7003", 0, 5000],
      ]);
      await entry("2027-03-01", [
        ["613", 2000, 0],
        ["550", 0, 2000],
      ]);
    }, 60_000);
    afterAll(async () => close());

    it("shows the result and refuses to close while a draft stands", async () => {
      const draft = await entry(
        "2027-04-01",
        [
          ["613", 100, 0],
          ["550", 0, 100],
        ],
        false,
      );
      const check = await a((s) => yearEndCheck(s, yearId));
      expect(check).toMatchObject({ revenueCents: 5000, costsCents: 2000, resultCents: 3000, canClose: false, hasNext: false });
      expect(check.items.find((i) => i.key === "drafts")).toMatchObject({ level: "block", count: 1 });
      await expect(a((s) => closeAndCarry(s, yearId, BY, NOW))).rejects.toThrow("drafts");
      await a(async (s) => {
        const { deleteDraft } = await import("../src/index.ts");
        await deleteDraft(s, draft);
      });
    });

    it("carries the balance sheet and the result into one opening entry of the next year, and closes", async () => {
      const done = await a((s) => closeAndCarry(s, yearId, BY, NOW + 100));
      expect(done.entryId).not.toBeNull();
      const years = await a(listYears);
      expect(years.map((y) => [y.start, y.closed])).toEqual([
        ["2027-01-01", true],
        ["2028-01-01", false],
      ]);
      const tb = await a((s) => trialBalance(s, done.nextYearId));
      const row = (c: string) => tb.rows.find((r) => r.code === c);
      expect(row("550")).toMatchObject({ debitCents: 13000, creditCents: 0 });
      expect(row("100")).toMatchObject({ creditCents: 10000 });
      expect(row("140")).toMatchObject({ creditCents: 3000 });
      expect(row("7003")).toBeUndefined();
      expect(tb.debitCents).toBe(tb.creditCents);
      await expect(a((s) => closeAndCarry(s, yearId, BY, NOW))).rejects.toThrow("already closed");
    });
  });
}

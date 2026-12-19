import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { bookTillCashCount, cashBook, listTillCashCounts, reverseEntry, setUpBooks, trialBalance } from "../src/index.ts";
import { BY, NOW, world } from "./setup.ts";

/*
 * What the till counted in its drawer, worked by hand. Terminal T1 expected 245.00 and counted 240.00 on 6 January 2027: 5.00 short,
 * booked as a cost (613) against the cash account. T2 expected 100.00 and counted 100.00: nothing to book. T3 counted 103.00 against 100.00:
 * 3.00 over, booked to 740. A training count and a count of another kind are not listed.
 */
const LATER = Date.UTC(2027, 0, 25, 12);
for (const target of TARGETS) {
  describe(`till cash counts on ${target.name}`, () => {
    let db: Db;
    let admin: Awaited<ReturnType<typeof world>>["admin"];
    let close: () => Promise<void>;
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const count = (
      id: string,
      day: string,
      terminal: string,
      expected: number,
      counted: number,
      training = 0,
      type = "till.cash_counted",
    ) => ({
      id: `e-${id}`,
      company_id: "a",
      site_id: null,
      device_id: null,
      device_seq: null,
      user_id: null,
      type,
      business_date: day,
      training,
      payload: JSON.stringify({
        countId: id,
        terminalId: terminal,
        staffId: "staff-1",
        expectedCents: expected,
        countedCents: counted,
        differenceCents: counted - expected,
        leftInDrawerCents: 0,
        note: id === "c1" ? "Change given wrongly" : null,
      }),
      at: NOW,
      recorded_at: NOW,
    });
    let yearId: string;
    beforeAll(async () => {
      ({ db, admin, close } = await world(target));
      yearId = (await a((s) => setUpBooks(s, {}, NOW))).id;
      await admin.kysely
        .insertInto("events")
        .values([
          count("c1", "2027-01-06", "T1", 24500, 24000),
          count("c2", "2027-01-06", "T2", 10000, 10000),
          count("c3", "2027-01-07", "T3", 10000, 10300),
          count("c4", "2027-01-07", "T4", 10000, 9000, 1),
          count("c5", "2027-01-07", "T5", 10000, 9000, 0, "till.sale"),
        ])
        .execute();
    }, 60_000);
    afterAll(async () => close());

    it("lists real counts, newest day first, none settled but the one without a difference", async () => {
      const list = await a((s) => listTillCashCounts(s));
      expect(list.map((c) => [c.countId, c.differenceCents, c.settled])).toEqual([
        ["c3", 300, false],
        ["c1", -500, false],
        ["c2", 0, true],
      ]);
      expect((await a((s) => listTillCashCounts(s, { from: "2027-01-07" }))).map((c) => c.countId)).toEqual(["c3"]);
    });

    it("books a shortage to 613 and a surplus to 740, each once, and again after the entry is taken back", async () => {
      const short = await a((s) => bookTillCashCount(s, { countId: "c1" }, BY, LATER));
      await a((s) => bookTillCashCount(s, { countId: "c3" }, BY, LATER + 1));
      const trial = await a((s) => trialBalance(s, yearId));
      expect(trial.rows.find((r) => r.code === "613")!.debitCents).toBe(500);
      expect(trial.rows.find((r) => r.code === "740")!.creditCents).toBe(300);
      const book = await a((s) => cashBook(s, { from: "2027-01-01", to: "2027-01-31" }));
      expect(book.closingCents).toBe(-500 + 300);
      await expect(a((s) => bookTillCashCount(s, { countId: "c1" }, BY, LATER + 2))).rejects.toThrow(/booked already/);
      await expect(a((s) => bookTillCashCount(s, { countId: "c2" }, BY, LATER + 2))).rejects.toThrow(/no difference/);
      expect((await a((s) => listTillCashCounts(s))).find((c) => c.countId === "c1")).toMatchObject({
        entryId: short.entryId,
        settled: true,
      });
      await a((s) => reverseEntry(s, short.entryId, {}, BY, LATER + 3));
      expect((await a((s) => listTillCashCounts(s))).find((c) => c.countId === "c1")!.settled).toBe(false);
      await a((s) => bookTillCashCount(s, { countId: "c1", accountCode: "612" }, BY, LATER + 4));
    });

    it("refuses an unknown count", async () => {
      await expect(a((s) => bookTillCashCount(s, { countId: "nope" }, BY, LATER))).rejects.toThrow(/not found/);
    });
  });
}

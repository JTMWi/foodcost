import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  bookTakings,
  createDraft,
  listAccounts,
  listJournals,
  monthlyFigures,
  postEntry,
  setUpBooks,
  tillAgainstBooks,
  type Account,
} from "../src/index.ts";
import { BY, NOW, world } from "./setup.ts";

/*
 * Figures across the parts, worked by hand. January 2027: income 100.00 + 100.00 (the takings of 6 January, net), food 30.00, staff 25.00 + 6.25,
 * other 5.00: result 163.75. February: income 50.00, food 10.00: result 40.00. The till closed 121.00 on 6 January and 60.50 on 7 January and 30.00 on 2 February;
 * only 6 January was booked as takings (121.00 with VAT). So January: till 181.50, booked 121.00, difference 60.50; February: 30.00 and none booked.
 */
const LATER = Date.UTC(2027, 2, 1, 12);
for (const target of TARGETS) {
  describe(`figures across the parts on ${target.name}`, () => {
    let db: Db;
    let admin: Awaited<ReturnType<typeof world>>["admin"];
    let close: () => Promise<void>;
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    let acc: Record<string, Account>;
    let yearId: string;
    let n = 0;
    const entry = (date: string, lines: [string, number, number][]) =>
      a(async (s) => {
        const journal = (await listJournals(s)).find((j) => j.kind === "misc")!.id;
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
        await postEntry(s, d.id, BY, NOW + n++);
      });
    const sale = (id: string, day: string, cents: number, vatCode = "A", kind = "sale") => ({
      id,
      company_id: "a",
      site_id: null,
      device_id: null,
      device_seq: null,
      user_id: null,
      type: "till.sale",
      business_date: day,
      training: 0,
      payload: JSON.stringify({ kind, lines: [{ totalCents: cents, vatCode }], payments: [] }),
      at: NOW,
      recorded_at: NOW,
    });

    beforeAll(async () => {
      ({ db, admin, close } = await world(target));
      yearId = (await a((s) => setUpBooks(s, {}, NOW))).id;
      acc = Object.fromEntries((await a(listAccounts)).map((x) => [x.code, x]));
      await entry("2027-01-10", [
        ["550", 10000, 0],
        ["7003", 0, 10000],
      ]);
      await entry("2027-01-15", [
        ["601", 3000, 0],
        ["620", 2500, 0],
        ["621", 625, 0],
        ["613", 500, 0],
        ["550", 0, 6625],
      ]);
      await entry("2027-02-10", [
        ["550", 5000, 0],
        ["7003", 0, 5000],
      ]);
      await entry("2027-02-12", [
        ["601", 1000, 0],
        ["550", 0, 1000],
      ]);
      await admin.kysely
        .insertInto("events")
        .values([sale("t1", "2027-01-06", 12100), sale("t2", "2027-01-07", 6050, "B"), sale("t3", "2027-02-02", 3000, "A")])
        .execute();
      await a((s) =>
        bookTakings(
          s,
          { date: "2027-01-06", sales: [{ vatCode: "A", grossCents: 12100 }], payments: [{ method: "card", cents: 12100 }] },
          BY,
          LATER,
        ),
      );
    }, 60_000);
    afterAll(async () => close());

    it("works the books' income, food, staff and other costs out per month", async () => {
      const { months } = await a((s) => monthlyFigures(s, yearId));
      expect(months.find((m) => m.month === "2027-01")).toEqual({
        month: "2027-01",
        revenueCents: 10000 + 10000,
        foodCents: 3000,
        staffCents: 3125,
        otherCostsCents: 500,
        resultCents: 20000 - 3000 - 3125 - 500,
      });
      expect(months.find((m) => m.month === "2027-02")).toMatchObject({ revenueCents: 5000, foodCents: 1000, resultCents: 4000 });
    });

    it("sets the till against the takings booked, and names the days not booked yet", async () => {
      const r = await a((s) => tillAgainstBooks(s, yearId));
      expect(r.months).toEqual([
        { month: "2027-01", tillCents: 18150, bookedCents: 12100, differenceCents: 6050 },
        { month: "2027-02", tillCents: 3000, bookedCents: 0, differenceCents: 3000 },
      ]);
      expect(r.unbookedDays).toEqual(["2027-01-07", "2027-02-02"]);
    });
  });
}

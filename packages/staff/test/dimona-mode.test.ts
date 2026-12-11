import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { getDimonaSchedule, modeOn, quarterOf, setDimonaMode } from "../src/index.ts";

describe("quarters", () => {
  it("finds the quarter of a date and the arrangement on it", () => {
    expect(quarterOf("2027-01-01")).toBe("2027-Q1");
    expect(quarterOf("2027-06-30")).toBe("2027-Q2");
    expect(quarterOf("2027-12-31")).toBe("2027-Q4");
    const s = [
      { from: "2027-Q2" as const, mode: "app" as const },
      { from: "2028-Q1" as const, mode: "tracking" as const },
    ];
    expect(modeOn([], "2030-05-01")).toBe("tracking");
    expect(modeOn(s, "2027-03-31")).toBe("tracking");
    expect(modeOn(s, "2027-04-01")).toBe("app");
    expect(modeOn(s, "2028-01-01")).toBe("tracking");
  });
});

for (const target of TARGETS) {
  describe(`who files Dimona, on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    beforeAll(async () => {
      let admin: Db;
      ({ db, admin, close } = await target.open());
      for (const c of ["a", "b"]) {
        await admin.kysely
          .insertInto("companies")
          .values({
            id: c,
            name: c,
            slug: c,
            country: "BE",
            currency: "EUR",
            prices_include_tax: 1,
            enterprise_number: null,
            employer_number: null,
          })
          .execute();
      }
    });
    afterAll(async () => close());

    it("changes only from a quarter that hasn't started, per company", async () => {
      await withCompany(db, "a", async (s) => {
        await expect(setDimonaMode(s, { mode: "app", from: "2027-Q1", today: "2027-02-10", now: 1 })).rejects.toThrow(/next quarter/);
        await expect(setDimonaMode(s, { mode: "app", from: "2026-Q4", today: "2027-02-10", now: 1 })).rejects.toThrow(/next quarter/);
        expect(await setDimonaMode(s, { mode: "app", from: "2027-Q2", today: "2027-02-10", now: 1 })).toEqual([
          { from: "2027-Q2", mode: "app" },
        ]);
        await setDimonaMode(s, { mode: "tracking", from: "2027-Q4", today: "2027-02-10", now: 2 });
        // A new plan for Q3 replaces the Q4 one; the same mode twice is not stored twice.
        expect(await setDimonaMode(s, { mode: "app", from: "2027-Q3", today: "2027-05-01", now: 3 })).toEqual([
          { from: "2027-Q2", mode: "app" },
        ]);
      });
      expect(await withCompany(db, "b", (s) => getDimonaSchedule(s))).toEqual([]);
    });
  });
}

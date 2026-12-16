import { describe, expect, it } from "vitest";
import {
  addDays,
  cleanLines,
  entryRef,
  isIsoDate,
  kindOfCode,
  reversed,
  unbalance,
  vatInside,
  vatOn,
  vatPercent,
  yearEndFor,
} from "../src/index.ts";

/* The pure rules, worked by hand. */
describe("entry lines", () => {
  const ok = { accountId: "x", debitCents: 12100 };
  it("takes a debit or a credit of whole cents", () => {
    expect(cleanLines([ok, { accountId: "y", creditCents: 12100, vatCode: "A", description: " Soup " }])).toEqual([
      { accountId: "x", debitCents: 12100, creditCents: 0, description: null, vatCode: null, siteId: null },
      { accountId: "y", debitCents: 0, creditCents: 12100, description: "Soup", vatCode: "A", siteId: null },
    ]);
  });
  it("refuses what is not a line", () => {
    expect(() => cleanLines([])).toThrow("Add at least one line.");
    expect(() => cleanLines([{ debitCents: 1 }])).toThrow("Line 1: choose an account.");
    expect(() => cleanLines([{ accountId: "x", debitCents: 1.5 }])).toThrow("Line 1: amounts are whole cents, not below 0.");
    expect(() => cleanLines([{ accountId: "x", debitCents: -1 }])).toThrow("Line 1: amounts are whole cents, not below 0.");
    expect(() => cleanLines([ok, { accountId: "x", debitCents: 1, creditCents: 1 }])).toThrow(
      "Line 2: a line is a debit or a credit, not both.",
    );
    expect(() => cleanLines([{ accountId: "x" }])).toThrow("Line 1: enter an amount.");
    expect(() => cleanLines([{ accountId: "x", debitCents: 1, vatCode: "Z" }])).toThrow("Line 1: that VAT code does not exist.");
    expect(() => cleanLines([{ accountId: "x", debitCents: 1e13 }])).toThrow("whole cents");
  });
  it("says how far an entry is from balancing, and takes one back by swapping sides", () => {
    const lines = cleanLines([ok, { accountId: "y", creditCents: 10000 }]);
    expect(unbalance(lines)).toBe(2100);
    const back = reversed(lines);
    expect(back.map((l) => [l.debitCents, l.creditCents])).toEqual([
      [0, 12100],
      [10000, 0],
    ]);
    expect(unbalance(back)).toBe(-2100);
  });
  it("prints an entry's reference", () => {
    expect(entryRef("PUR", "2027-01-01", 12)).toBe("PUR/2027/0012");
    expect(entryRef("PUR", "2027-01-01", null)).toBe("PUR draft");
  });
});

describe("accounts and dates", () => {
  it("gives a kind from the number", () => {
    const kinds = Object.fromEntries(
      ["100", "174", "230", "300", "400", "440", "451", "550", "600", "7000"].map((c) => [c, kindOfCode(c)]),
    );
    expect(kinds).toEqual({
      "100": "equity",
      "174": "liability",
      "230": "asset",
      "300": "asset",
      "400": "asset",
      "440": "liability",
      "451": "liability",
      "550": "asset",
      "600": "expense",
      "7000": "income",
    });
  });
  it("works out dates in UTC", () => {
    expect(isIsoDate("2027-02-29")).toBe(false);
    expect(isIsoDate("2028-02-29")).toBe(true);
    expect(addDays("2027-12-31", 1)).toBe("2028-01-01");
    expect(yearEndFor("2027-01-01")).toBe("2027-12-31");
    expect(yearEndFor("2027-07-01")).toBe("2028-06-30");
    expect(yearEndFor("2028-02-29")).toBe("2029-02-28");
  });
});

describe("VAT", () => {
  it("reads the percentage of a code on a day", () => {
    expect(vatPercent("A", "2027-03-01")).toBe(21);
    expect(vatPercent("B", "2027-03-01")).toBe(12);
    expect(vatPercent("C", "2027-03-01")).toBe(6);
    expect(vatPercent("Z", "2027-03-01")).toBeNull();
    // A rate with a later start wins from that day on.
    const rates = [
      { code: "B" as const, percent: 12, from: "1996-01-01", doubt: "" },
      { code: "B" as const, percent: 9, from: "2027-07-01", doubt: "" },
    ];
    expect(vatPercent("B", "2027-06-30", rates)).toBe(12);
    expect(vatPercent("B", "2027-07-01", rates)).toBe(9);
    expect(vatPercent("B", "1990-01-01", rates)).toBeNull();
  });
  it("splits a gross amount and adds VAT to a net one, in whole cents", () => {
    expect(vatInside(12100, 21)).toBe(2100);
    expect(vatInside(1000, 12)).toBe(107); // 1000 × 12 / 112 = 107.14
    expect(vatInside(1050, 6)).toBe(59); // 1050 × 6 / 106 = 59.43
    expect(vatInside(500, 0)).toBe(0);
    expect(vatOn(10000, 21)).toBe(2100);
    expect(vatOn(1, 21)).toBe(0);
    expect(vatOn(3, 12)).toBe(0); // 0.36
    expect(vatOn(5, 12)).toBe(1); // 0.6
  });
});

import { describe, expect, it } from "vitest";
import { depositOf, roundCents, totalsOf } from "../src/index.ts";

/* Worked by hand. A private quote carries VAT in its prices. */
describe("what a quote adds up to", () => {
  const lines = [
    { qty: 40, unitCents: 1200, vatPercent: 12 }, // 48 000
    { qty: 40, unitCents: 250, vatPercent: 21 }, // 10 000
    { qty: 1, unitCents: -2000, vatPercent: 12 }, // a discount
  ];

  it("works VAT out once per rate from prices that include it", () => {
    const t = totalsOf(lines, true);
    expect(t.lineCents).toEqual([48000, 10000, -2000]);
    // 21 %: 10 000 / 1.21 = 8 264.46 -> 8 264, VAT 1 736. 12 %: 46 000 / 1.12 = 41 071.43 -> 41 071, VAT 4 929.
    expect(t.byRate).toEqual([
      { vatPercent: 21, netCents: 8264, vatCents: 1736, grossCents: 10000 },
      { vatPercent: 12, netCents: 41071, vatCents: 4929, grossCents: 46000 },
    ]);
    expect(t.netCents).toBe(49335);
    expect(t.vatCents).toBe(6665);
    expect(t.totalCents).toBe(56000);
  });

  it("puts VAT on top of a business quote", () => {
    const t = totalsOf(
      [
        { qty: 40, unitCents: 1071, vatPercent: 12 }, // 42 840
        { qty: 40, unitCents: 207, vatPercent: 21 }, // 8 280
      ],
      false,
    );
    // 12 %: 42 840 x 0.12 = 5 140.8 -> 5 141. 21 %: 8 280 x 0.21 = 1 738.8 -> 1 739.
    expect(t.byRate.map((r) => r.vatCents)).toEqual([1739, 5141]);
    expect(t.netCents).toBe(51120);
    expect(t.totalCents).toBe(58000);
  });

  it("rounds halves away from zero and shares a deposit", () => {
    expect(roundCents(2.5)).toBe(3);
    expect(roundCents(-2.5)).toBe(-3);
    expect(totalsOf([{ qty: 0.5, unitCents: 5, vatPercent: 0 }], false).lineCents).toEqual([3]);
    expect(depositOf(56000, 30)).toBe(16800);
    expect(depositOf(56000, null)).toBe(0);
  });
});

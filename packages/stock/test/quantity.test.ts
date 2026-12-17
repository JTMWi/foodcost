import { describe, expect, it } from "vitest";
import { InputError } from "@foodcost/kitchen";
import { QUANTITY_MAX, quantity } from "../src/stock.ts";

/* What an amount on a count or a move may be, worked by hand. */
describe("quantity", () => {
  it("takes 0, a number and a number in text, rounded to four places", () => {
    expect(quantity(0, "qty")).toBe(0);
    expect(quantity("2.5", "qty")).toBe(2.5);
    expect(quantity(1.23456, "qty")).toBe(1.2346);
    expect(quantity(QUANTITY_MAX, "qty")).toBe(10_000_000);
  });

  it("refuses an amount that is missing, negative, not a number or a slip of many zeros", () => {
    for (const bad of [null, undefined, "", "  ", false, true, -1, "abc", Number.NaN, Infinity, QUANTITY_MAX + 1, 1_000_000_000]) {
      expect(() => quantity(bad, "qty"), String(bad)).toThrow(InputError);
    }
    expect(() => quantity(20_000_000, "qty")).toThrow("The quantity is a number from 0 to 10,000,000.");
  });
});

import { cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { setNumberFormat } from "@foodcost/ui";
import { money, qty } from "../src/format.ts";

/* Prices as "€ 1,50" (Dutch), "1,50 €" (French) or "€1.50" (English): the business chooses, else the app's language. */
const nbsp = /\s/g;
const plain = (s: string) => s.replace(nbsp, " ");

afterEach(() => {
  cleanup();
  setNumberFormat("");
});

describe("writing prices", () => {
  it("follows the business's choice in each style", () => {
    setNumberFormat("nl");
    expect(plain(money(150, "EUR"))).toBe("€ 1,50");
    setNumberFormat("fr");
    expect(plain(money(150, "EUR"))).toBe("1,50 €");
    expect(plain(money(123450, "EUR"))).toBe("1 234,50 €");
    setNumberFormat("en");
    expect(money(150, "EUR")).toBe("€1.50");
    expect(qty(1234.5678)).toBe("1,234.568");
    setNumberFormat("nl");
    expect(qty(1234.5678)).toBe("1.234,568");
  });
});

import { describe, expect, it } from "vitest";
import { countableSales, mapLines, type Sale } from "../src/index.ts";

describe("till contract helpers", () => {
  it("maps till products to ours and flags unknown ones", () => {
    const lines = mapLines(
      [
        { tillProductId: "LS-1", quantity: 2, unitPriceCents: 450, vatCode: "A", modifiers: [] },
        { tillProductId: "LS-99", quantity: 1, unitPriceCents: 300, vatCode: "B", modifiers: ["no onion"] },
      ],
      [{ productId: "cola", tillProductId: "LS-1" }],
    );
    expect(lines.map((l) => l.productId)).toEqual(["cola", null]);
  });

  it("never counts training tickets", () => {
    const sale = (training: boolean): Sale => ({
      tillSaleId: training ? "t" : "s",
      tillId: "till-1",
      siteId: "s1",
      channel: "dine_in",
      at: 0,
      businessDate: "2026-12-08",
      lines: [],
      totalCents: 0,
      training,
      staffId: null,
    });
    expect(countableSales([sale(false), sale(true)]).map((s) => s.tillSaleId)).toEqual(["s"]);
  });
});

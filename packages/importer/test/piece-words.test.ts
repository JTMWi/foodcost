import { describe, expect, it } from "vitest";
import { parseLine, unitFromMealie } from "../src/lines.ts";
import { qtyUnit } from "../src/invoice-read.ts";
import { parseSize } from "../src/barcode.ts";

/* A piece is stored as `each`; the words people and files use for it all have to land there. */
const WORDS = ["each", "ea", "ea.", "piece", "pieces", "pc", "pc.", "pcs", "stuk", "stuks", "st"];

describe("the words for a piece", () => {
  it("are all read as a piece on an invoice", () => {
    for (const w of WORDS) expect(qtyUnit(w), w).toBe("each");
  });

  it("are read as a piece in a recipe line", () => {
    for (const w of ["piece", "pieces", "pc", "pcs", "stuk", "stuks"]) expect(parseLine(`2 ${w} paprika`).u, w).toBe("each");
  });

  it("are read as a piece from Mealie", () => {
    for (const w of ["piece", "pieces", "stuk", "stuks"]) expect(unitFromMealie(w, 2)?.u, w).toBe("each");
  });

  it("are read as a piece in a pack size", () => {
    for (const w of ["pc", "pcs", "piece", "pieces", "stuk", "stuks", "st"])
      expect(parseSize(`12 ${w}`), w).toEqual({ value: 12, unit: "each" });
  });
});
